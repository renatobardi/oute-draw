package ai

import "errors"

// Money is counted in micro-dollars (1 US$ = 1 000 000), always as integers.
const (
	MicroPerDollar = 1_000_000
	// InitialCredit is what every person gets once, paid by the house key.
	InitialCredit = 3 * MicroPerDollar
)

// ErrUnpricedModel means the answer came from a model the price table does not know.
// A call like that is refused and logged: it is never charged as zero.
var ErrUnpricedModel = errors.New("model not in the price table")

// Price is what a model costs, in nano-dollars per token. The list price in US$ per
// million tokens times 1000 is exactly that number, so no step needs a fraction.
type Price struct {
	Input, Output, CacheRead, CacheWrite int64
}

// prices is versioned here on purpose: a change of price is a code change with a
// review. Cache reads cost a tenth of the input price and 5-minute cache writes
// 1.25 times it. The list prices below were NOT checked against the provider's
// price page in this change (#146); confirm them before turning the credit on (#6).
var prices = map[string]Price{
	"claude-fable-5-2":  {Input: 15_000, Output: 75_000, CacheRead: 1_500, CacheWrite: 18_750},
	"claude-opus-5-5":   {Input: 5_000, Output: 25_000, CacheRead: 500, CacheWrite: 6_250},
	"claude-sonnet-5-5": {Input: 3_000, Output: 15_000, CacheRead: 300, CacheWrite: 3_750},
	"claude-haiku-5-5":  {Input: 1_000, Output: 5_000, CacheRead: 100, CacheWrite: 1_250},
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
		nano += u.Input*p.Input + u.Output*p.Output + u.CacheRead*p.CacheRead + u.CacheWrite*p.CacheWrite
		tokens += u.Input + u.Output + u.CacheRead + u.CacheWrite
	}
	if tokens <= 0 {
		return 0, errors.New("the answer reported no usage")
	}
	return (nano + 999) / 1000, nil
}

// maxCost is the most a call can cost under any model of the table, for the hold: the
// whole request counted as input at one token per byte (above any real tokenizer) plus
// the output limit. The server may answer with a fallback model, hence the maximum.
func maxCost(inputBytes int, maxOutput int64) int64 {
	var in, out int64
	for _, p := range prices {
		in, out = max(in, p.Input), max(out, p.Output)
	}
	return (int64(inputBytes)*in + maxOutput*out + 999) / 1000
}

// Priced reports whether the table has the model: DRAW_AI_MODEL must be one of them.
func Priced(model string) bool {
	_, ok := prices[model]
	return ok
}
