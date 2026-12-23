package legal

// Party is one company that receives data from the app, or from the browser of whoever uses
// it. The table of the privacy page is made from this list, and a test compares it with the
// hosts the code names (hosts_test.go): a new host fails the build until it is here.
//
// Country is where the company has its seat. Where it processes the data is not something
// this code knows, and the page says so.
type Party struct {
	Company, Country string
	// Use is what the app asks of it; Data, what it receives; When, in what case.
	Use, Data, When string
	// Hosts are the ones the code contacts. The hosting, the backup and the e-mail have
	// none here: which company it is comes from the configuration.
	Hosts []string
	only  func(Facts) bool
}

const (
	aiData = "a descrição ou o pedido escrito, o código do diagrama, a foto ou o PDF anexado, e as regras e os exemplos de IA do workspace. Não vão o nome nem o e-mail de quem pediu"
	usa    = "Estados Unidos"
)

func anyAI(f Facts) bool  { return f.AICredit || f.AIOwnKey }
func ownKey(f Facts) bool { return f.AIOwnKey }

// ownKeyParty is a provider reached directly, only with the key the person saved for it.
func ownKeyParty(company, country, host string) Party {
	return Party{Company: company, Country: country, Use: "Inteligência artificial com a chave da própria pessoa", Data: aiData,
		When: "só quando a pessoa salva uma chave deste provedor", Hosts: []string{host}, only: ownKey}
}

var parties = []Party{
	{Company: "Google", Country: usa, Use: "Login", Data: "o pedido de entrada; o Google devolve o e-mail e o nome da conta",
		When: "ao entrar com a conta Google", only: func(Facts) bool { return true }},
	{Company: "OpenRouter, e por ele o provedor do modelo", Country: usa, Use: "Inteligência artificial", Data: aiData,
		When: "quando alguém usa a IA com o crédito do workspace, ou com uma chave própria do OpenRouter", Hosts: []string{"openrouter.ai"}, only: anyAI},
	ownKeyParty("OpenAI", usa, "api.openai.com"),
	ownKeyParty("Anthropic", usa, "api.anthropic.com"),
	ownKeyParty("Google (Gemini)", usa, "generativelanguage.googleapis.com"),
	ownKeyParty("Groq", usa, "api.groq.com"),
	ownKeyParty("Mistral AI", "França", "api.mistral.ai"),
	ownKeyParty("DeepSeek", "China", "api.deepseek.com"),
	{Company: "Automattic (Gravatar)", Country: usa, Use: "Figura do avatar", Data: "um resumo (SHA-256) do e-mail, enviado pelo servidor",
		When: "só quando a pessoa escolhe o Gravatar no perfil", Hosts: []string{"gravatar.com", "www.gravatar.com", "secure.gravatar.com"}, only: func(Facts) bool { return true }},
	{Company: "GitHub", Country: usa, Use: "Figura do avatar", Data: "o nome de usuário do GitHub que a pessoa digitou, enviado pelo servidor",
		When: "só quando a pessoa escolhe o GitHub no perfil", Hosts: []string{"github.com", "avatars.githubusercontent.com"}, only: func(Facts) bool { return true }},
	{Company: "Google", Country: usa, Use: "Descoberta de rede da chamada (STUN)", Data: "o endereço IP, enviado pelo navegador",
		When: "ao entrar numa chamada de voz", Hosts: []string{"stun.l.google.com"}, only: func(f Facts) bool { return f.calls("stun.l.google.com") }},
}

// Parties is the whole list, whatever is on in this deployment.
func Parties() []Party { return append([]Party(nil), parties...) }

func knownHost(host string) bool {
	for _, p := range parties {
		for _, h := range p.Hosts {
			if h == host {
				return true
			}
		}
	}
	return false
}
