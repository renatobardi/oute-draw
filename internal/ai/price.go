package ai

import "errors"

// Money is counted in micro-dollars (1 US$ = 1 000 000), always as integers.
const (
	MicroPerDollar = 1_000_000
	// InitialCredit is what every workspace gets once, paid by the house key.
	InitialCredit = 1 * MicroPerDollar
)

// ErrUnpricedModel means the answer came from a model the price table does not know.
// A call like that is refused and logged: it is never charged as zero.
var ErrUnpricedModel = errors.New("model not in the price table")

// Rate is what a token costs, in nano-dollars. The list price in US$ per million tokens
// times 1000 is exactly that number, so no step needs a fraction.
type Rate struct {
	Input, Output, CacheRead, CacheWrite int64
}

// Price is what a model costs. From LongFrom input tokens on, the whole call is priced at
// Long. Window is the most input the model takes, which bounds what no count of ours can.
type Price struct {
	Rate
	LongFrom int64
	Long     Rate
	Window   int64
}

func (p Price) rate(input int64) Rate {
	if p.LongFrom > 0 && input >= p.LongFrom {
		return p.Long
	}
	return p.Rate
}

// prices is the explicit list of models that may be called (DRAW_AI_MODEL and
// DRAW_AI_VISION_MODEL must be in it), what a call may cost at most (the hold) and the
// fallback price when the answer carries no cost. A change of price is a code change with a
// review. Read on 2026-12-23 from OpenRouter's own list, https://openrouter.ai/api/v1/models
// (pricing, pricing.overrides and context_length). The cost the provider returns in the
// answer wins over them.
var prices = map[string]Price{
	"openai/gpt-6-luna": {
		Rate:     Rate{Input: 100, Output: 500, CacheRead: 10, CacheWrite: 125},
		LongFrom: 272_000,
		Long:     Rate{Input: 200, Output: 750, CacheRead: 20, CacheWrite: 250},
		Window:   1_050_000,
	},
}

// Usage is the token count of one sampling step, with the model that ran it.
type Usage struct {
	Model                                string
	Input, Output, CacheRead, CacheWrite int64
}

// Cost returns what the steps cost in micro-dollars, rounded up so that the sum of
// many small calls never undercharges. A model outside the table fails the whole
// bill, and so does a bill of zero tokens: nothing is ever debited as zero.
func Cost(steps []Usage) (int64, error) {
	var nano int64
	var tokens int64
	for _, u := range steps {
		p, ok := prices[u.Model]
		if !ok {
			return 0, ErrUnpricedModel
		}
		r := p.rate(u.Input + u.CacheRead + u.CacheWrite)
		nano += u.Input*r.Input + u.Output*r.Output + u.CacheRead*r.CacheRead + u.CacheWrite*r.CacheWrite
		tokens += u.Input + u.Output + u.CacheRead + u.CacheWrite
	}
	if tokens <= 0 {
		return 0, errors.New("the answer reported no usage")
	}
	return (nano + 999) / 1000, nil
}

// maxCost is the most a call can cost under any model of the table, for the hold: every
// input token at its dearest price (writing the cache costs more than plain input) plus the
// output limit. The maximum over the table covers whichever model answers.
func maxCost(in inputCeiling, maxOutput int64) int64 {
	var most int64
	for _, p := range prices {
		tokens := in.tokens
		if in.unbounded {
			tokens = p.Window
		}
		r := p.rate(tokens)
		most = max(most, tokens*max(r.Input, r.CacheRead, r.CacheWrite)+maxOutput*r.Output)
	}
	return (most + 999) / 1000
}

// Priced reports whether the table has the model: DRAW_AI_MODEL must be one of them.
func Priced(model string) bool {
	_, ok := prices[model]
	return ok
}
