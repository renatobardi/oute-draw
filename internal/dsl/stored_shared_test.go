package dsl

import (
	"encoding/binary"
)

// What a test finds stored: documents as browsers write them (Yjs, encoding v1), made by hand
// so that who wrote and in how many pieces is what the test says. They are here, and not beside
// the time limit tests that first used them, because those are not compiled with -race.

// typedByTwo is a paragraph typed by two people taking turns, one letter each: in the stored
// document every letter is apart, and weighs several times what it weighs written at once.
func typedByTwo(letters int) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	var by [2][]byte
	// Client 1: the paragraph (clock 0), its text (clock 1) and the first letter (clock 2).
	by[0] = str(num(str(num(append(by[0], 7), 1), "document"), 3), "paragraph")
	by[0] = num(num(num(append(by[0], 7, 0), 1), 0), 6)
	by[0] = str(num(num(append(by[0], 4, 0), 1), 1), "a")
	for i := 1; i < letters; i++ {
		// The letter before is of the other: client 1 has the even ones, from clock 2, and client 2
		// the odd ones, from clock 0.
		who, left := i%2, [2]int{2, i/2 - 1}
		if who == 1 {
			left = [2]int{1, 2 + i/2}
		}
		by[who] = str(num(num(append(by[who], 4|0x80), left[0]), left[1]), "a")
	}
	out := num(nil, 2)
	out = append(num(num(num(out, (letters+1)/2+2), 1), 0), by[0]...)
	out = append(num(num(num(out, letters/2), 2), 0), by[1]...)
	return num(out, 0)
}

// byOne is a paragraph written at once by one person, the client 1: the paragraph (clock 0), its
// text (clock 1) and the letters (from clock 2).
func byOne(text string) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	out := num(num(num(num(nil, 1), 3), 1), 0)
	out = str(num(str(num(append(out, 7), 1), "document"), 3), "paragraph")
	out = num(num(num(append(out, 7, 0), 1), 0), 6)
	out = str(num(num(append(out, 4, 0), 1), 1), text)
	return num(out, 0)
}

// paragraphsByTwo is a document of that many paragraphs, each typed by two people taking turns,
// one letter each, the client 1 and the client 2. In bold, the mark opens before the letters and
// closes after them, both by the client 1.
func paragraphsByTwo(paragraphs, letters int, bold bool) []byte {
	return paragraphsByTwoFrom(1, paragraphs, letters, bold)
}

// browserClient is a number as a browser draws for its copy, among billions: it takes four
// bytes where it is written, and the same letters weigh almost half as much again.
const browserClient = 1 << 21

// paragraphsByTwoFrom is paragraphsByTwo with the clients first and first+1.
func paragraphsByTwoFrom(first, paragraphs, letters int, bold bool) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	var by [2][]byte
	var clock [2]int
	before := 0
	for p := range paragraphs {
		// The paragraph, after the one before, and its text.
		paragraph := clock[0]
		if p == 0 {
			by[0] = str(num(append(by[0], 7), 1), "document")
		} else {
			by[0] = num(num(append(by[0], 7|0x80), first), before)
		}
		by[0] = str(num(by[0], 3), "paragraph")
		by[0] = num(num(num(append(by[0], 7, 0), first), paragraph), 6)
		clock[0] += 2
		before = paragraph
		// What is in the text, each after the one before: the first hangs from the text itself.
		last := [2]int{0, 0}
		put := func(who int, kind byte, content func(b []byte) []byte) {
			if last[0] == 0 {
				by[who] = num(num(append(by[who], kind, 0), first), paragraph+1)
			} else {
				by[who] = num(num(append(by[who], kind|0x80), last[0]), last[1])
			}
			by[who] = content(by[who])
			last = [2]int{first + who, clock[who]}
			clock[who]++
		}
		mark := func(value string) func(b []byte) []byte {
			return func(b []byte) []byte { return str(str(b, "bold"), value) }
		}
		if bold {
			put(0, 6, mark("{}"))
		}
		for i := range letters {
			put(i%2, 4, func(b []byte) []byte { return str(b, "a") })
		}
		if bold {
			put(0, 6, mark("null"))
		}
	}
	out := num(nil, 2)
	out = append(num(num(num(out, clock[0]), first), 0), by[0]...)
	out = append(num(num(num(out, clock[1]), first+1), 0), by[1]...)
	return num(out, 0)
}

// byManyCopies is a document of empty paragraphs, each written by another copy, one after the
// other: with everything erased, each still leaves its mark.
func byManyCopies(count int) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	out := num(nil, count)
	for i := range count {
		out = num(num(num(out, 1), 1000+i), 0)
		if i == 0 {
			out = str(num(append(out, 7), 1), "document")
		} else {
			out = num(num(append(out, 7|0x80), 1000+i-1), 0)
		}
		out = str(num(out, 3), "paragraph")
	}
	return num(out, 0)
}
