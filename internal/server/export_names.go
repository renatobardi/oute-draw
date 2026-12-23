package server

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// maxFileName bounds the name taken from a title, in bytes: with a suffix and an extension
// it stays under the 255 that the file systems take.
const maxFileName = 150

// deviceNames are the names Windows keeps for devices, with any extension.
var deviceNames = map[string]bool{"con": true, "prn": true, "aux": true, "nul": true,
	"com1": true, "com2": true, "com3": true, "com4": true, "com5": true, "com6": true, "com7": true, "com8": true, "com9": true,
	"lpt1": true, "lpt2": true, "lpt3": true, "lpt4": true, "lpt5": true, "lpt6": true, "lpt7": true, "lpt8": true, "lpt9": true}

// fileName turns a title, which is anything a person typed, into one name of a file: no
// separator, no "..", nothing invisible, nothing a system refuses or treats as a device.
func fileName(title string) string {
	var b strings.Builder
	for _, r := range norm.NFC.String(strings.ToValidUTF8(title, "")) {
		switch {
		case strings.ContainsRune(`/\:*?"<>|`, r):
			r = '-'
		case unicode.IsSpace(r):
			r = ' '
		case !unicode.IsPrint(r): // controls, and the marks that turn the text around
			continue
		}
		if b.Len()+utf8.RuneLen(r) > maxFileName {
			break
		}
		b.WriteRune(r)
	}
	name := strings.Trim(b.String(), " .")
	if name == "" {
		return "sem nome"
	}
	base, _, _ := strings.Cut(name, ".")
	if deviceNames[strings.ToLower(strings.TrimSpace(base))] {
		name = "_" + name
	}
	return name
}

// uniqueNames hands out names that do not repeat, not even for a system that ignores case.
type uniqueNames struct {
	taken map[string]bool
	next  map[string]int
}

func newUniqueNames() *uniqueNames {
	return &uniqueNames{taken: map[string]bool{}, next: map[string]int{}}
}

func (u *uniqueNames) of(name string) string {
	key := fold(name)
	out := name
	for n := max(2, u.next[key]); u.taken[fold(out)]; n++ {
		out = fmt.Sprintf("%s (%d)", name, n)
		u.next[key] = n + 1
	}
	u.taken[fold(out)] = true
	return out
}

func fold(s string) string { return strings.ToLower(strings.ToUpper(norm.NFKC.String(s))) }
