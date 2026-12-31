//go:build race

package dsl

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// CI runs the tests only with -race, where the time limit tests (limit_test.go)
// are not compiled. This runs them in a process of their own, without it, with the
// ceilings for a shared runner. Each test is a subtest here, one after the other: CI
// spreads them over machines with -run and -skip (.github/workflows/ci.yml). It has three
// machines, picked by the names Shaped and Hub: the one of each of these has time left, and
// the one of all the rest does not. A test in `beside` runs inside the subtest of that name,
// after it, and so on its machine.
func TestTimeLimitsWithoutRace(t *testing.T) {
	// Compiled first: -test.timeout only starts counting when the binary runs, so it
	// is worked out after the build has taken its share of the outer deadline.
	bin := filepath.Join(t.TempDir(), "dsl.test")
	if out, err := exec.Command("go", "test", "-race=false", "-c", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("building the time limit tests without -race: %v\n%s", err, out)
	}
	type limits struct {
		name string
		// -test.run succeeds when nothing matches: a renamed case must not pass unseen.
		ran []string
	}
	run := func(t *testing.T, c limits) {
		deadline, has := t.Deadline()
		timeout, ok := innerTimeout(deadline, has, time.Now())
		if !ok {
			t.Fatalf("no time left for the time limit tests before the deadline at %s", deadline)
		}
		test := "Test" + c.name + "WithinTheTimeLimit"
		cmd := exec.Command(bin, "-test.v", "-test.count=1", "-test.timeout="+timeout.String(), "-test.run=^"+test+"$")
		cmd.Env = append(os.Environ(), sharedRunnerEnv+"=1")
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("time limit tests without -race (-test.timeout=%s): %v\n%s", timeout, err, out)
		}
		t.Logf("%s", out) // the time of each case, in the log of CI (issue #552)
		for _, name := range c.ran {
			if !strings.Contains(string(out), "--- PASS: "+test+"/"+name+" (") {
				t.Errorf("%s/%s did not run\n%s", test, name, out)
			}
		}
	}
	beside := map[string][]limits{
		// The machine of all the rest took 18 min 35 s of its 20 on a slow runner, 7 of them in
		// UnreadSizeAnswers; the one of Shaped took 4 min 33 s.
		"Shaped": {{"EditDocument", []string{
			"one_list", "one_list_of_equal_items,_changed_at_both_ends", "one_list_of_equal_items,_with_one_more_at_each_end", "one_table", "one_quote", "one_list_of_lists",
		}}, {"UnreadSizeAnswers", []string{
			"218_KB_typed_by_two", "503_KB_typed_by_two", "645_KB_typed_by_two", "666_KB_typed_by_two", "716_KB_typed_by_two", "787_KB_typed_by_two", "1_MiB_typed_by_two", "1_MiB_by_one",
			"12000_copies", "20000_copies", "30000_copies",
			"50_KB_and_a_damaged_record", "120_KB_and_a_damaged_record", "135_KB_and_a_damaged_record", "200_KB_and_a_damaged_record", "600_KB_and_a_damaged_record",
			"a_large_text_again_over_itself",
		}}},
		"Hub": {{"UnreadSizeAnswersOverManyParagraphs", []string{
			"2700_paragraphs_by_two", "2800_paragraphs_by_two", "4000_paragraphs_by_two", "5000_paragraphs_by_two", "5500_paragraphs_by_two", "3000_paragraphs_in_bold_by_two",
			"1000_paragraphs_by_two_and_a_damaged_record", "5000_paragraphs_by_two_and_a_damaged_record",
			"2800_paragraphs_by_two_browsers", "5000_paragraphs_by_two_browsers",
		}}},
	}
	for _, c := range []limits{
		{"BackEdges", []string{"30_self-loops_direita"}},
		{"Hub", []string{"100_back_direita", "150_back_direita"}},
		{"Scattered", []string{"direita", "esquerda", "baixo", "cima"}},
		{"ScatteredWithLabels", []string{"direita", "esquerda", "baixo", "cima"}},
		{"Annotations", []string{"hub_direita", "300_nodes_direita"}},
		{"Sequence", []string{"300_participants_600_messages_direita", "longest_labels_direita"}},
		{"Swimlane", []string{"10_lanes_scattered_direita", "10_lanes_scattered_cima", "300_lanes_scattered_baixo", "600_between_two_steps_direita", "300_self-loops_and_300_equal_baixo"}},
		{"Table", []string{"300_entities_scattered_direita", "300_entities_scattered_cima", "300_in_a_cycle_baixo", "600_between_two_direita", "600_self-relations_direita", "1000_fields_direita", "1000_cells_direita"}},
		{"KeepHand", []string{"300_nodes", "1000_fields"}},
		{"Grid", []string{"300_cards_of_the_whole_width_direita", "300_cards_scattered_direita", "300_diamonds_with_every_name_direita", "names_of_4000_letters_direita"}},
		{"Markdown", []string{"asterisks", "brackets", "nested_lists", "nested_quotes", "table_1000x10", "table_at_the_ceiling", "one_address,_many_times", "paragraphs_from_bold_to_italic"}},
		{"ApplyMarkdownUnread", []string{"table_at_the_ceiling", "paragraphs_from_bold_to_italic", "figures", "over_a_large_stored_document", "what_does_not_fit_with_what_was_there"}},
		{"Shaped", []string{"300_diamonds_direita", "300_diamonds_esquerda", "300_diamonds_baixo", "300_diamonds_cima", "100_back_to_a_diamond_direita", "300_ellipses_baixo"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			run(t, c)
			for _, b := range beside[c.name] {
				t.Run(b.name, func(t *testing.T) { run(t, b) })
			}
		})
	}
}
