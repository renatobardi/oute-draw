//go:build race

package svgicon

// raceOn: the CI runs this package with -race, which makes the painter several times slower.
const raceOn = true
