package manifest

import (
	"strings"
	"testing"
)

func TestUnknownThemeFallsBack(t *testing.T) {
	got := Sanitize(Layout{Theme: "spaceship"})
	if got.Theme != DefaultTheme {
		t.Fatalf("want %s, got %s", DefaultTheme, got.Theme)
	}
}

func TestUnknownPropFallsBack(t *testing.T) {
	got := Sanitize(Layout{Props: []string{"bookshelf", "dragon"}})
	if got.Props[1] != DefaultProp {
		t.Fatalf("want %s, got %s", DefaultProp, got.Props[1])
	}
}

func TestPropsAreCapped(t *testing.T) {
	props := []string{"table", "table", "table", "table", "table", "table", "table", "table"}
	got := Sanitize(Layout{Props: props})
	if len(got.Props) != MaxProps {
		t.Fatalf("want %d props, got %d", MaxProps, len(got.Props))
	}
}

func TestActionsDedupedAndFiltered(t *testing.T) {
	got := Sanitize(Layout{Actions: []string{"checkin", "checkin", "fly", "board"}})
	if strings.Join(got.Actions, ",") != "checkin,board" {
		t.Fatalf("unexpected actions: %v", got.Actions)
	}
}

func TestLibraryRefsPassThrough(t *testing.T) {
	for _, ref := range []string{
		"bookshelf@2",
		"bookshelf@2?shelves=4&wood=oak",
		"oak_chair@1?tint=#8b5a2b",
	} {
		got := Sanitize(Layout{Props: []string{ref}})
		if got.Props[0] != ref {
			t.Fatalf("want %q, got %q", ref, got.Props[0])
		}
	}
}

func TestBadLibraryRefsFallBack(t *testing.T) {
	bad := []string{
		"bookshelf@x",
		"bookshelf@0",
		"Bad@1",
		"@1",
		"bookshelf@1?",
		"bookshelf@1?shelves",
		"bookshelf@1?a=",
		"bookshelf@1?a=b;c=d",
		"bookshelf@1?a=<b>",
		"oak_chair",
	}
	for _, p := range bad {
		got := Sanitize(Layout{Props: []string{p}})
		if got.Props[0] != DefaultProp {
			t.Fatalf("%q should fall back, got %q", p, got.Props[0])
		}
	}
}

func TestStringFormat(t *testing.T) {
	l := Layout{Theme: "library", Props: []string{"bookshelf", "globe"}, Actions: []string{"checkin", "board"}}
	want := "theme=library;props=bookshelf,globe;actions=checkin,board"
	if l.String() != want {
		t.Fatalf("want %q, got %q", want, l.String())
	}
}

func TestParseRoundTrip(t *testing.T) {
	in := "theme=vault;props=chest,banner;actions=reward"
	if got := Normalize(in); got != in {
		t.Fatalf("want %q, got %q", in, got)
	}
}

func TestNormalizeReplacesInvalid(t *testing.T) {
	got := Normalize("theme=spaceship;props=dragon,globe;actions=fly,checkin")
	want := "theme=tavern;props=table,globe;actions=checkin"
	if got != want {
		t.Fatalf("want %q, got %q", want, got)
	}
}

func TestNormalizeEmptyAndGarbage(t *testing.T) {
	want := "theme=tavern;props=;actions="
	for _, in := range []string{"", "nonsense", ";;;", "foo=bar"} {
		if got := Normalize(in); got != want {
			t.Fatalf("Normalize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestNormalizeKeepsLibraryRefWithEquals(t *testing.T) {
	in := "theme=library;props=bookshelf@2?shelves=4&wood=oak,globe;actions=checkin"
	if got := Normalize(in); got != in {
		t.Fatalf("want %q, got %q", in, got)
	}
}
