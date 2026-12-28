package store

import (
	"encoding/json"
	"errors"
	"testing"
)

// sixRoles is a palette as it was saved before #428: only the first six roles.
func sixRoles() TeamStyle {
	t := DefaultTeamStyle()
	t.Name = "Estilo da casa"
	delete(t.Palette, "pessoa")
	delete(t.Palette, "ia")
	t.Palette["servico"] = PaletteColor{Name: "Azul da casa", Stroke: "#0A5CAD", Soft: "#e0efff"}
	return t
}

func TestPaletteSavedWithSixRolesStaysValidAndGetsTheDefaultOfTheNewOnes(t *testing.T) {
	style := sixRoles()
	if err := style.Validate(); err != nil {
		t.Fatalf("six roles = %v, want valid", err)
	}
	def := DefaultTeamStyle().Palette
	for _, id := range []string{"pessoa", "ia"} {
		if style.Palette[id] != def[id] {
			t.Errorf("%s = %+v, want the default %+v", id, style.Palette[id], def[id])
		}
	}
	if style.Palette["servico"].Stroke != "#0a5cad" || len(style.Palette) != 8 {
		t.Errorf("the saved colours must stay: servico = %+v, roles = %d", style.Palette["servico"], len(style.Palette))
	}
	if err := style.Validate(); err != nil {
		t.Errorf("validating again (open, then save) = %v", err)
	}
}

func TestStoredRowWithSixRolesIsReadAsTheSavedStyle(t *testing.T) {
	raw, err := json.Marshal(sixRoles())
	if err != nil {
		t.Fatal(err)
	}
	got := readStyle(raw, "outro nome")
	if got.Name != "Estilo da casa" || got.Palette["servico"].Name != "Azul da casa" || got.Palette["ia"].Stroke != DefaultTeamStyle().Palette["ia"].Stroke {
		t.Fatalf("read = %+v, want the saved style with the default for pessoa and ia", got)
	}
}

func TestPaletteWithAnOddSetOfRolesIsRefused(t *testing.T) {
	cases := map[string]func(TeamStyle) TeamStyle{
		"seven roles, lacking an old one": func(s TeamStyle) TeamStyle { delete(s.Palette, "dados"); return s },
		"six, but not the first six": func(s TeamStyle) TeamStyle {
			delete(s.Palette, "dados")
			delete(s.Palette, "ia")
			return s
		},
		"unknown role": func(s TeamStyle) TeamStyle {
			s.Palette["roxo"] = PaletteColor{Name: "x", Stroke: "#000000", Soft: "#ffffff"}
			return s
		},
		"bad colour on a new role": func(s TeamStyle) TeamStyle {
			s.Palette["ia"] = PaletteColor{Name: "IA", Stroke: "red", Soft: "#ffffff"}
			return s
		},
	}
	for name, mutate := range cases {
		style := mutate(DefaultTeamStyle())
		if err := style.Validate(); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: err = %v, want ErrInvalid", name, err)
		}
	}
}
