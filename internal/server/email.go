package server

import (
	"embed"
	"html/template"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/store"
)

// The e-mails the app sends: the invitation and the notice of a mention. Each goes as text
// and as a page with the look of the app (docs/design/ds-draw.md, "E-mails"). Names, titles
// and comments are text from people: html/template escapes them in the page, and mailText
// takes away what would let them pass for something else.

//go:embed email
var emailFiles embed.FS

var emailPages = template.Must(template.ParseFS(emailFiles, "email/*.html"))

func emailImage(id string) mailer.Image {
	png, err := emailFiles.ReadFile("email/" + id + ".png")
	if err != nil {
		panic(err)
	}
	return mailer.Image{ID: id + "@draw", Name: id + ".png", PNG: png}
}

var (
	emailMark   = emailImage("marca")
	emailInvite = emailImage("convite")
)

// emailView is what the pages show.
type emailView struct {
	// Preview is the line an inbox shows after the subject.
	Preview string
	Who     string
	// Initial stands for who wrote, the way the avatar does in the app.
	Initial   string
	Workspace string
	To        string
	ToName    string
	Title     string
	Excerpt   string
	Link      string
	// Profile is where the notices are turned off; empty without a public address.
	Profile string
	Home    string
}

// mailText is text from a person as one line of an e-mail: no control characters, none that
// reorder what comes after, and at most max characters.
func mailText(s string, max int) string { return excerpt(mailer.OneLine(s), max) }

func initialOf(name string) string {
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return string(unicode.ToUpper(r))
		}
	}
	return "@"
}

func emailPage(name string, v emailView) string {
	var b strings.Builder
	// The pages are in the binary and take only strings: they fail in the tests or never. If one
	// did, the e-mail still goes, as text.
	if err := emailPages.ExecuteTemplate(&b, name, v); err != nil || !utf8.ValidString(b.String()) {
		return ""
	}
	return b.String()
}

// inviteMail invites a person to a workspace.
func inviteMail(to, who, workspace, link, publicURL string) mailer.Message {
	v := emailView{Who: mailText(who, 60), Workspace: mailText(workspace, 80), To: to, Link: link, Home: publicURL}
	v.Initial = initialOf(v.Who)
	v.Preview = "Aceite em até 7 dias para ver e criar desenhos com o time."
	return mailer.Message{
		To:      to,
		Subject: v.Who + " convidou você para o workspace “" + v.Workspace + "” no Draw",
		Body: v.Who + " convidou você para o workspace “" + v.Workspace + "” no Draw.\n\n" +
			"O Draw é um lugar para desenhar diagramas, comentar e apresentar com o time, ao vivo.\n\n" +
			"Aceitar o convite:\n" + link + "\n\n" +
			"Entre com a conta Google deste e-mail: " + to + "\n" +
			"O convite vale por 7 dias e só funciona uma vez.\n\n" +
			"Não esperava este convite? Ignore este e-mail: nada muda se você não aceitar.\n\n" +
			"--\nDraw · Pense junto. Mostre pronto.\n",
		HTML:   emailPage("convite.html", v),
		Images: []mailer.Image{emailMark, emailInvite},
	}
}

// mentionMail tells a person that a comment points at them. It carries the name of the
// drawing and the start of the comment, nothing else of the drawing.
func mentionMail(j store.MailJob, publicURL string) mailer.Message {
	v := emailView{
		Who: mailText(j.AuthorName, 60), To: j.To, ToName: mailText(j.ToName, 60),
		Title: mailText(j.SceneTitle, 80), Excerpt: mailText(j.Body, 200), Home: publicURL,
	}
	v.Initial, v.Preview = initialOf(v.Who), v.Excerpt
	var b strings.Builder
	b.WriteString("Olá, " + v.ToName + ".\n\n")
	b.WriteString(v.Who + " mencionou você num comentário do desenho “" + v.Title + "”:\n\n")
	b.WriteString("“" + v.Excerpt + "”\n\n")
	off := "Para não receber mais, desligue o e-mail em Perfil, “Notificações de menção”"
	if publicURL != "" {
		v.Link, v.Profile = publicURL+"/scene/"+j.SceneID, publicURL+"/?view=perfil"
		b.WriteString("Abrir o desenho:\n" + v.Link + "\n\n")
		off += ":\n" + v.Profile
	} else {
		off += "."
	}
	b.WriteString("Você recebe este aviso quando alguém menciona você num comentário. " + off + "\n\n")
	b.WriteString("--\nDraw · Pense junto. Mostre pronto.\n")
	return mailer.Message{
		To: j.To, Subject: v.Who + " mencionou você em “" + v.Title + "”", Body: b.String(),
		HTML: emailPage("mencao.html", v), Images: []mailer.Image{emailMark},
	}
}
