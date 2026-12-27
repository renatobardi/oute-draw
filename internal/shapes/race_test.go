//go:build race

package shapes

// raceOn: the CI runs this package with -race, which makes the calls several times slower.
const raceOn = true
