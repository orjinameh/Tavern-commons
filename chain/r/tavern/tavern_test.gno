package tavern

import (
	"strings"
	"testing"
)

const (
	alice = address("g1skl80cuz8zq3lul9pgz5pc35l2pfzgxgfpsqkx")
	bob   = address("g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj")
)

func resetState() {
	visits = nil
	visited = make(map[string]bool)
	notes = nil
	noteCount = make(map[string]int)
	claimed = make(map[string]bool)
	inventory = make(map[string][]string)
}

func TestCheckInOncePerAddress(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	ok, err := CheckIn(cross(cur))
	if err != nil || !ok {
		t.Fatalf("CheckIn() = %v, %v", ok, err)
	}
	if ok, err := CheckIn(cross(cur)); err == nil || ok {
		t.Fatal("second CheckIn by the same address must fail")
	}
	if VisitorCount() != 1 {
		t.Fatalf("VisitorCount = %d, want 1", VisitorCount())
	}

	testing.SetRealm(testing.NewUserRealm(bob))
	if ok, err := CheckIn(cross(cur)); err != nil || !ok {
		t.Fatalf("bob CheckIn() = %v, %v", ok, err)
	}
	if VisitorCount() != 2 {
		t.Fatalf("VisitorCount = %d, want 2", VisitorCount())
	}
}

func TestPostNeedsCheckIn(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	if ok, err := Post(cross(cur), "hello"); err == nil || ok {
		t.Fatal("Post before CheckIn must fail")
	}
	if _, err := CheckIn(cross(cur)); err != nil {
		t.Fatal(err)
	}
	if ok, err := Post(cross(cur), "hello there"); err != nil || !ok {
		t.Fatalf("Post() = %v, %v", ok, err)
	}
	if NoteCount() != 1 {
		t.Fatalf("NoteCount = %d, want 1", NoteCount())
	}
}

func TestPostValidationAndLimit(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	if _, err := CheckIn(cross(cur)); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "   ", "a [link](x)", "quote \" here", "x`y", "<b>", strings.Repeat("a", 141)} {
		if ok, err := Post(cross(cur), bad); err == nil || ok {
			t.Fatalf("Post(%q) must fail", bad)
		}
	}
	for i := 0; i < maxPerUser; i++ {
		if ok, err := Post(cross(cur), "note"); err != nil || !ok {
			t.Fatalf("note %d: %v", i, err)
		}
	}
	if ok, err := Post(cross(cur), "one too many"); err == nil || ok {
		t.Fatal("a 4th note must fail")
	}
}

func TestQuestReward(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	if _, err := ClaimReward(cross(cur)); err == nil {
		t.Fatal("reward before check-in must fail")
	}
	if _, err := CheckIn(cross(cur)); err != nil {
		t.Fatal(err)
	}
	if _, err := ClaimReward(cross(cur)); err == nil {
		t.Fatal("reward before posting must fail")
	}
	if _, err := Post(cross(cur), "good ale tonight"); err != nil {
		t.Fatal(err)
	}
	name, err := ClaimReward(cross(cur))
	if err != nil || name != RewardName {
		t.Fatalf("ClaimReward() = %q, %v", name, err)
	}
	if _, err := ClaimReward(cross(cur)); err == nil {
		t.Fatal("second claim must fail")
	}
	me := Render("me/" + alice.String())
	if !strings.Contains(me, "\"claimed\":true") || !strings.Contains(me, "\"items\":[\"banner\"]") {
		t.Fatalf("unexpected me page: %s", me)
	}
	// someone else has nothing
	if !strings.Contains(Render("me/"+bob.String()), "\"checkedIn\":false") {
		t.Fatal("bob should not be checked in")
	}
}

func TestOwnerOnly(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	if ok, err := SetGreeting(cross(cur), "hi"); err == nil || ok {
		t.Fatal("non-owner SetGreeting must fail")
	}
	if ok, err := SetQuest(cross(cur), "t", "x"); err == nil || ok {
		t.Fatal("non-owner SetQuest must fail")
	}
	testing.SetRealm(testing.NewUserRealm(Owner))
	if ok, err := SetGreeting(cross(cur), "Ale is on the house tonight"); err != nil || !ok {
		t.Fatalf("owner SetGreeting: %v", err)
	}
	if !strings.Contains(Render("json/state"), "Ale is on the house tonight") {
		t.Fatal("greeting not shown in state")
	}
}

func TestRender(cur realm, t *testing.T) {
	resetState()
	if !strings.Contains(Render(""), "_Nobody yet._") {
		t.Fatal("empty room should say nobody yet")
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	if _, err := CheckIn(cross(cur)); err != nil {
		t.Fatal(err)
	}
	if _, err := Post(cross(cur), "hello board"); err != nil {
		t.Fatal(err)
	}
	page := Render("")
	if !strings.Contains(page, RoomName) || !strings.Contains(page, alice.String()) ||
		!strings.Contains(page, "Visitors: **1**") || !strings.Contains(page, "hello board") {
		t.Fatalf("unexpected page:\n%s", page)
	}
	st := Render("json/state")
	if !strings.HasPrefix(st, "{") || !strings.HasSuffix(st, "}") ||
		!strings.Contains(st, "\"visitorCount\":1") || !strings.Contains(st, "\"text\":\"hello board\"") {
		t.Fatalf("unexpected state: %s", st)
	}
	if !strings.Contains(Render("nope"), "Not found") {
		t.Fatal("unknown path should say not found")
	}
}

func TestLayout(t *testing.T) {
	want := "theme=tavern;props=table,fireplace,banner;actions=checkin,board,quest,reward"
	if Layout() != want {
		t.Fatalf("Layout() = %q, want %q", Layout(), want)
	}
}
