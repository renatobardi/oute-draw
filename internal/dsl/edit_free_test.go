package dsl

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

// EditFree is Edit without the budget of a frame, which is a rule of the AI of the app (#381).
// What stays is the ceilings of the language. Nothing here lays a diagram out, so it is quick
// and runs under -race too.
func TestEditFreeHasNoBudgetButTheCeilingsOfTheLanguage(t *testing.T) {
	e := engine(t)
	ctx := t.Context()

	// 12 nodes in one frame: the budget is 9.
	var many strings.Builder
	var ops []string
	for i := range 12 {
		fmt.Fprintf(&many, "n%d \"N\"\n", i)
		ops = append(ops, fmt.Sprintf(`{"op":"add_node","id":"x%d"}`, i))
	}
	list := `{"ops":[` + strings.Join(ops[:3], ",") + `]}`
	var refused *EditError
	if _, _, err := e.Edit(ctx, many.String(), list); !errors.As(err, &refused) || !strings.Contains(strings.Join(refused.Problems, "\n"), "9") {
		t.Fatalf("Edit let a frame past the budget of the AI: %v", err)
	}
	code, preview, err := e.EditFree(ctx, many.String(), list)
	if err != nil || strings.Count(code, `"N"`) != 12 || len(preview.Added) != 3 {
		t.Fatalf("EditFree: %v %d %+v\n%s", err, len(preview.Added), preview, code)
	}

	// 300 nodes is the ceiling of the language: the 300th goes in, the 301st does not.
	var b strings.Builder
	for i := range 299 {
		fmt.Fprintf(&b, "n%d\n", i)
	}
	if _, preview, err := e.EditFree(ctx, b.String(), `{"ops":[{"op":"add_node","id":"last"}]}`); err != nil || len(preview.Added) != 1 {
		t.Fatalf("the 300th node: %v", err)
	}
	b.WriteString("last\n")
	if _, _, err := e.EditFree(ctx, b.String(), `{"ops":[{"op":"add_node","id":"over"}]}`); !errors.As(err, &refused) || !strings.Contains(refused.Problems[0], "300") {
		t.Fatalf("the 301st node: %v", err)
	}

	// 600 connections too.
	b.Reset()
	b.WriteString("a\nb\n" + strings.Repeat("a > b\n", 599))
	if _, _, err := e.EditFree(ctx, b.String(), `{"ops":[{"op":"add_edge","from":"b","to":"a"}]}`); err != nil {
		t.Fatalf("the 600th connection: %v", err)
	}
	b.WriteString("b > a\n")
	if _, _, err := e.EditFree(ctx, b.String(), `{"ops":[{"op":"add_edge","from":"b","to":"a"}]}`); !errors.As(err, &refused) || !strings.Contains(refused.Problems[0], "600") {
		t.Fatalf("the 601st connection: %v", err)
	}

	// Past 50 operations, and operations that are not valid, are refused as in Edit.
	fifty := strings.Repeat(`{"op":"add_node","id":"a"},`, 50)
	if _, _, err := e.EditFree(ctx, "a\n", `{"ops":[`+fifty+`{"op":"add_node","id":"b"}]}`); !errors.As(err, &refused) {
		t.Fatalf("51 operations: %v", err)
	}
}
