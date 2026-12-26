package server

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/store"
)

// maxToolSVG keeps an exported image from flooding an agent's context.
const maxToolSVG = 512 << 10

// A picture goes to the model as an image, not as text: what bounds it is what a client
// takes in one answer.
const (
	maxToolPNG = 2 << 20
	// toolWidth is how wide a picture is when the agent does not say: enough to read a
	// diagram, and cheap to look at.
	toolWidth = 1200
)

// mcpGuide is all an agent needs to write a diagram without being helped.
const mcpGuide = `O Draw guarda desenhos feitos por código: você escreve o diagrama e o layout é automático.
Para mudar um desenho, leia o código com get_scene e use apply_diff (ou update_scene para trocar tudo).

Linguagem, uma instrução por linha:
  // comentário
  estilo direcao: direita            (direita, baixo, esquerda, cima)
  web "Site" [icone: globo, papel: externo]
  grupo "Servidor" papel: servico {
    api "API" [icone: servidor]
    db "Postgres" [icone: banco, papel: dados]
  }
  web > api : HTTPS                  (conexão com rótulo)
  api --> db                         (tracejada: assíncrona)
  a > b > c                          (encadeada)
O id de um nó é a primeira palavra da linha dele (web, api, db); é ele que as conexões e add_comment usam.
Declare cada nó antes de usá-lo numa conexão; conexões ligam nós, não grupos.
Papéis: externo, servico, seguranca, dados, mensageria, destaque.
Ícones: globo, servidor, escudo, cubo, banco, usuario, usuarios, nuvem, fila, chave, cadeado, email, pasta, rede, celular, computador, codigo, terminal, relogio, engrenagem, ia, funcao, disco, conteiner, arquivo. Valem também nomes de marcas (docker, PostgreSQL, "Google Cloud") e dos ícones enviados pelo time. Uma linha extra embaixo do nome: [legenda: "texto"].
Também aceita Mermaid (flowchart e graph), que é convertido.
Limites: 20.000 caracteres, 300 nós, 600 conexões.
Um erro no código volta com linha:coluna, e nada é gravado.
version é opcional nas mudanças: mande a que você leu (a primeira é 0) para ser avisado se alguém mudou o desenho no meio.`

type (
	listScenesIn struct {
		Query      string `json:"query,omitempty" jsonschema:"texto buscado no título e no conteúdo"`
		Collection string `json:"collection,omitempty" jsonschema:"id de uma coleção, ou none para os que estão fora de coleções"`
	}
	listScenesOut struct {
		Scenes []sceneSummary `json:"scenes"`
	}
	collectionsOut struct {
		Collections []store.Collection `json:"collections"`
	}
	sceneIn struct {
		ID string `json:"id" jsonschema:"id do desenho"`
	}
	createSceneIn struct {
		Title        string  `json:"title" jsonschema:"título do desenho"`
		Code         string  `json:"code" jsonschema:"código do diagrama"`
		CollectionID *string `json:"collectionId,omitempty" jsonschema:"coleção em que o desenho entra"`
	}
	updateSceneIn struct {
		ID      string `json:"id" jsonschema:"id do desenho"`
		Code    string `json:"code" jsonschema:"o código inteiro, que substitui o atual"`
		Version *int64 `json:"version,omitempty" jsonschema:"versão lida: recusa a mudança se o desenho mudou desde então"`
	}
	applyDiffIn struct {
		ID      string     `json:"id" jsonschema:"id do desenho"`
		Edits   []codeEdit `json:"edits" jsonschema:"trocas aplicadas em ordem; se uma falhar, nenhuma vale"`
		Version *int64     `json:"version,omitempty" jsonschema:"versão lida: recusa a mudança se o desenho mudou desde então"`
	}
	exportImageIn struct {
		ID     string `json:"id" jsonschema:"id do desenho"`
		Format string `json:"format,omitempty" jsonschema:"svg (o padrão: o texto do SVG) ou png (a imagem, para um modelo que vê imagens conferir o desenho)"`
		Width  int    `json:"width,omitempty" jsonschema:"só para png: a largura máxima em pixels, de 64 a 2400; o padrão é 1200. Menor custa menos para olhar"`
	}
	commentIn struct {
		ID string `json:"id" jsonschema:"id do desenho"`
		commentInput
	}
)

// agentMCP is the MCP endpoint (streamable HTTP, no sessions). It runs behind
// agentGate, so every request carries its own token and nothing outlives it.
func (s *Server) agentMCP() http.Handler {
	schemas := mcp.NewSchemaCache()
	return mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		return s.mcpServer(callOf(r.Context()), schemas)
	}, &mcp.StreamableHTTPOptions{
		Stateless: true, JSONResponse: true, MaxRequestBodyBytes: maxAgentBody,
		Logger: slog.New(slog.DiscardHandler),
	})
}

// mcpServer offers the tools this call may use, and only those.
func (s *Server) mcpServer(c *agentCall, schemas *mcp.SchemaCache) *mcp.Server {
	m := mcp.NewServer(&mcp.Implementation{Name: "oute-draw", Version: "1"},
		&mcp.ServerOptions{Instructions: mcpGuide, SchemaCache: schemas})

	tool(s, m, c, scopeRead, "list_scenes", "Lista os desenhos, do mais recente ao mais antigo (até 500).",
		func(ctx context.Context, in listScenesIn) (listScenesOut, string, error) {
			list, err := s.agentList(ctx, in.Query, in.Collection)
			return listScenesOut{list}, "", err
		})
	tool(s, m, c, scopeRead, "list_collections", "Lista as coleções de desenhos.",
		func(ctx context.Context, _ struct{}) (collectionsOut, string, error) {
			list, err := s.store.ListCollections(ctx)
			return collectionsOut{list}, "", err
		})
	tool(s, m, c, scopeRead, "get_scene", "Lê um desenho: título, versão e o código do diagrama.",
		func(ctx context.Context, in sceneIn) (sceneDetail, string, error) {
			out, err := s.agentGet(ctx, in.ID)
			return out, in.ID, err
		})
	tool(s, m, c, scopeWrite, "create_scene", "Cria um desenho a partir do código de um diagrama. Para conferir como ficou, peça export_image com format=png.\n\n"+mcpGuide,
		func(ctx context.Context, in createSceneIn) (sceneDetail, string, error) {
			out, err := s.agentCreate(ctx, c, in.Title, in.CollectionID, in.Code)
			return out, out.ID, err
		})
	tool(s, m, c, scopeWrite, "update_scene", "Troca o código inteiro do diagrama de um desenho. O que foi desenhado à mão fica. Para conferir como ficou, peça export_image com format=png.",
		func(ctx context.Context, in updateSceneIn) (sceneDetail, string, error) {
			out, err := s.agentRewrite(ctx, c, in.ID, in.Version, replaceCode(in.Code))
			return out, in.ID, err
		})
	// A diff needs both: what it answers, even when refused, tells what the code says.
	if c.can(scopeRead) {
		tool(s, m, c, scopeWrite, "apply_diff", "Muda trechos do código do diagrama de um desenho. Cada trecho antigo tem que ocorrer uma única vez no código devolvido por get_scene. Para conferir como ficou, peça export_image com format=png.",
			func(ctx context.Context, in applyDiffIn) (sceneDetail, string, error) {
				out, err := s.agentRewrite(ctx, c, in.ID, in.Version, editCode(in.Edits))
				return out, in.ID, err
			})
	}
	tool(s, m, c, scopeRead, "export_image", "Exporta o desenho como imagem. format=png devolve a imagem em si: peça-a depois de criar ou mudar um desenho, olhe o resultado (rótulos sobrepostos, grupos apertados, setas cruzadas) e corrija o código. Sem format, devolve o texto de um SVG simplificado.",
		func(ctx context.Context, in exportImageIn) (any, string, error) {
			switch in.Format {
			case "", "svg":
				if in.Width != 0 {
					return plainText(""), in.ID, refuse(http.StatusBadRequest, "width is for format=png")
				}
				out, _, err := s.agentExport(ctx, in.ID, "svg", 0)
				if err == nil && len(out.data) > maxToolSVG {
					err = refuse(http.StatusRequestEntityTooLarge, "this image is too large for a tool answer: download GET /api/v1/scenes/%s/export", in.ID)
				}
				return plainText(out.data), in.ID, err
			case "png":
				width := in.Width
				if width == 0 {
					width = toolWidth
				}
				if width < raster.MinWidth || width > raster.MaxWidth {
					return toolImage{}, in.ID, refuse(http.StatusBadRequest, "width is a number of pixels from %d to %d", raster.MinWidth, raster.MaxWidth)
				}
				out, _, err := s.agentExport(ctx, in.ID, "png", width)
				if err == nil && len(out.data) > maxToolPNG {
					err = refuse(http.StatusRequestEntityTooLarge, "this picture is too large for a tool answer: ask for a smaller width, or download GET /api/v1/scenes/%s/export?format=png", in.ID)
				}
				return toolImage{mime: out.mime, data: out.data}, in.ID, err
			}
			return plainText(""), in.ID, refuse(http.StatusBadRequest, "format must be svg or png")
		})
	tool(s, m, c, scopeRead, "list_comments", "Lista os comentários de um desenho.",
		func(ctx context.Context, in sceneIn) (commentsOut, string, error) {
			if _, err := s.liveScene(ctx, in.ID); err != nil {
				return commentsOut{}, in.ID, err
			}
			list, err := s.store.ListComments(ctx, in.ID)
			return commentsOut{list}, in.ID, err
		})
	tool(s, m, c, scopeComment, "add_comment", "Comenta num desenho, de preferência preso a um nó do diagrama.",
		func(ctx context.Context, in commentIn) (store.Comment, string, error) {
			out, err := s.agentComment(ctx, c, in.ID, in.commentInput)
			return out, in.ID, err
		})
	// Like a diff, it needs both: the findings quote the diagram.
	if c.can(scopeRead) {
		tool(s, m, c, scopeWrite, "review_scene", "Revisa a arquitetura e a segurança de um desenho com as regras do Draw (rota sem login, dado sem backup, ponto único de falha, segredo em texto) e deixa os achados como comentários presos aos nós. Rodar de novo não repete um achado que segue aberto. Gasta crédito de IA da pessoa dona do token. Exige os escopos read e write.",
			func(ctx context.Context, in sceneIn) (reviewResult, string, error) {
				out, err := s.reviewScene(ctx, c.user.ID, c.author(), in.ID)
				return out, in.ID, err
			})
	}
	return m
}

type commentsOut struct {
	Comments []store.Comment `json:"comments"`
}

// plainText is a tool answer that is not JSON.
type plainText string

// toolImage is a tool answer that is an image: the client hands it to the model as one.
type toolImage struct {
	mime string
	data []byte
}

// tool registers one tool if the call has the scope. Each use is recorded on its own,
// and a request that batches several pays for each.
func tool[In, Out any](s *Server, m *mcp.Server, c *agentCall, scope, name, description string, run func(context.Context, In) (Out, string, error)) {
	if !c.can(scope) {
		return
	}
	readOnly := scope == scopeRead
	mcp.AddTool(m, &mcp.Tool{Name: name, Description: description, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: readOnly}},
		func(ctx context.Context, _ *mcp.CallToolRequest, in In) (res *mcp.CallToolResult, out Out, err error) {
			start, status, sceneID := time.Now(), http.StatusOK, ""
			c.mu.Lock()
			c.tools++
			first := c.tools == 1
			c.mu.Unlock()
			defer func() {
				// This runs outside net/http's goroutine: a panic here would end the server.
				if p := recover(); p != nil {
					s.log.Error("tool panicked", "tool", name, "panic", fmt.Sprint(p), "stack", string(debug.Stack()))
					status, err = http.StatusInternalServerError, refuse(http.StatusInternalServerError, "internal error")
				}
				// Like the gate, a call over the limit leaves no line: the limit must hold for
				// writes to the trail too.
				if status == http.StatusTooManyRequests {
					return
				}
				s.record(ctx, c, store.APICall{Method: http.MethodPost, Route: "/mcp", Tool: name, SceneID: sceneID, Status: status}, start)
			}()
			if !first && !s.agentAllowed(c.user.ID, c.token.WorkspaceID) {
				status = http.StatusTooManyRequests
				c.warnLimited(s.log)
				return nil, out, refuse(status, "rate limit exceeded")
			}
			out, sceneID, err = run(ctx, in)
			if err != nil {
				known := s.agentErr(err)
				status = known.status
				return nil, out, known
			}
			if text, ok := any(out).(plainText); ok {
				var none Out
				return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(text)}}}, none, nil
			}
			if pic, ok := any(out).(toolImage); ok {
				var none Out
				return &mcp.CallToolResult{Content: []mcp.Content{&mcp.ImageContent{Data: pic.data, MIMEType: pic.mime}}}, none, nil
			}
			return nil, out, nil
		})
}
