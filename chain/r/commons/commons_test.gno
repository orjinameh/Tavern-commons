package commons

import (
	"strings"
	"testing"
	"time"
)

const (
	alice = address("g1skl80cuz8zq3lul9pgz5pc35l2pfzgxgfpsqkx")
	bob   = address("g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj")
)

func resetState() {
	rooms = make(map[string]*Room)
	roomIDs = nil
	roomPaths = make(map[string]string)
	adventurers = make(map[string]*Adventurer)
	adventurerN = nil
	setNow(1000)
}

func setNow(now int64) {
	ctx := testing.GetContext()
	ctx.Time = time.Unix(now, 0)
	testing.SetContext(ctx)
}

func mustContain(t *testing.T, got, want string) {
	t.Helper()
	if !strings.Contains(got, want) {
		t.Fatalf("expected output to contain %q\n--- got ---\n%s", want, got)
	}
}

func mustNotContain(t *testing.T, got, bad string) {
	t.Helper()
	if strings.Contains(got, bad) {
		t.Fatalf("expected output NOT to contain %q\n--- got ---\n%s", bad, got)
	}
}

func regTavern(cur realm, t *testing.T) {
	t.Helper()
	_, err := Register(cross(cur), "tavern", "The Grand Tavern", "Chill, chat and make friends.",
		"gno.land/r/dev/tavern", "cozy,social", false, "theme=tavern;props=table,fireplace;actions=checkin")
	if err != nil {
		t.Fatalf("Register() error: %v", err)
	}
}

func TestRegisterAndRender(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	regTavern(cur, t)

	r, ok := GetRoom("tavern")
	if !ok {
		t.Fatal("room not found after Register")
	}
	if r.Owner != alice || r.Gated || r.CreatedAt != 1000 || len(r.Tags) != 2 {
		t.Fatalf("room = %+v", r)
	}
	if RoomCount() != 1 {
		t.Fatalf("RoomCount = %d", RoomCount())
	}

	home := Render("")
	mustContain(t, home, "The Grand Tavern")
	mustContain(t, home, "Rooms: **1**")
	mustNotContain(t, home, "(/r/dev/commons:room/tavern) 🔒")

	page := Render("room/tavern")
	mustContain(t, page, "gno.land/r/dev/tavern")
	mustContain(t, page, "Door: open")
	mustContain(t, page, alice.String())
}

func TestGatedRoomShowsLock(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	_, err := Register(cross(cur), "vault", "The Vault", "Wristband holders only.",
		"gno.land/r/dev/vault", "secret", true, "theme=vault;props=chest,banner;actions=reward")
	if err != nil {
		t.Fatalf("Register() error: %v", err)
	}
	mustContain(t, Render(""), "(/r/dev/commons:room/vault) 🔒")
	mustContain(t, Render("room/vault"), "needs a Wristband pass")
}

func TestLayoutIsNormalized(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	_, err := Register(cross(cur), "odd", "Odd Room", "Bad layout in.",
		"gno.land/r/dev/odd", "", false, "theme=spaceship;props=dragon;actions=fly")
	if err != nil {
		t.Fatalf("Register() error: %v", err)
	}
	r, _ := GetRoom("odd")
	if r.Layout != "theme=tavern;props=table;actions=" {
		t.Fatalf("layout = %q", r.Layout)
	}
}

func TestRegisterValidation(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	regTavern(cur, t)

	bad := []struct {
		name                          string
		id, nm, desc, path, tags, lay string
	}{
		{"bad id upper", "Tavern2", "Name", "desc", "gno.land/r/dev/x1", "", ""},
		{"bad id short", "a", "Name", "desc", "gno.land/r/dev/x2", "", ""},
		{"duplicate id", "tavern", "Name", "desc", "gno.land/r/dev/x3", "", ""},
		{"duplicate path", "other", "Name", "desc", "gno.land/r/dev/tavern", "", ""},
		{"bad path prefix", "other", "Name", "desc", "gno.land/p/dev/x4", "", ""},
		{"bad path chars", "other", "Name", "desc", "gno.land/r/dev/x 5", "", ""},
		{"empty name", "other", "", "desc", "gno.land/r/dev/x6", "", ""},
		{"markdown in name", "other", "[evil](http://x)", "desc", "gno.land/r/dev/x7", "", ""},
		{"backtick in desc", "other", "Name", "a`b", "gno.land/r/dev/x8", "", ""},
		{"long desc", "other", "Name", strings.Repeat("x", 101), "gno.land/r/dev/x9", "", ""},
		{"too many tags", "other", "Name", "desc", "gno.land/r/dev/y1", "aa,bb,cc,dd", ""},
		{"bad tag", "other", "Name", "desc", "gno.land/r/dev/y2", "OK", ""},
	}
	for _, c := range bad {
		if _, err := Register(cross(cur), c.id, c.nm, c.desc, c.path, c.tags, false, c.lay); err == nil {
			t.Fatalf("%s: expected error", c.name)
		}
	}
	if RoomCount() != 1 {
		t.Fatalf("failed calls must not change state, RoomCount = %d", RoomCount())
	}
}

func TestMaxRoomsPerOwner(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	ids := []string{"room-a", "room-b", "room-c"}
	for _, id := range ids {
		if _, err := Register(cross(cur), id, "Room "+id, "desc", "gno.land/r/dev/"+id, "", false, ""); err != nil {
			t.Fatalf("Register(%s) error: %v", id, err)
		}
	}
	if _, err := Register(cross(cur), "room-d", "Room d", "desc", "gno.land/r/dev/room-d", "", false, ""); err == nil {
		t.Fatal("expected limit error for a 4th room")
	}

	testing.SetRealm(testing.NewUserRealm(bob))
	if _, err := Register(cross(cur), "room-d", "Room d", "desc", "gno.land/r/dev/room-d", "", false, ""); err != nil {
		t.Fatalf("a different owner should still be able to list: %v", err)
	}
}

func TestRemoveOwnerOnly(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	regTavern(cur, t)

	testing.SetRealm(testing.NewUserRealm(bob))
	if err := Remove(cross(cur), "tavern"); err == nil {
		t.Fatal("non-owner must not remove a room")
	}
	if RoomCount() != 1 {
		t.Fatal("room should still be listed")
	}

	testing.SetRealm(testing.NewUserRealm(alice))
	if err := Remove(cross(cur), "tavern"); err != nil {
		t.Fatalf("owner Remove() error: %v", err)
	}
	if RoomCount() != 0 {
		t.Fatal("room should be delisted")
	}
	if err := Remove(cross(cur), "tavern"); err == nil {
		t.Fatal("removing twice should fail")
	}
	// The ID and path are free again after removal.
	regTavern(cur, t)
}

func TestJoin(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	if err := Join(cross(cur), "Alice"); err != nil {
		t.Fatalf("Join() error: %v", err)
	}
	if err := Join(cross(cur), "Alice again"); err == nil {
		t.Fatal("joining twice should fail")
	}
	if err := Join(cross(cur), ""); err == nil {
		t.Fatal("empty name should fail")
	}
	a, ok := GetAdventurer(alice)
	if !ok || a.Name != "Alice" || a.JoinedAt != 1000 {
		t.Fatalf("adventurer = %+v ok=%v", a, ok)
	}
	if _, ok := GetAdventurer(bob); ok {
		t.Fatal("bob has not joined")
	}
	mustContain(t, Render(""), "Adventurers: **1**")
	mustContain(t, Render("adventurer/"+alice.String()), "Alice")
}

func TestJSONRooms(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	regTavern(cur, t)

	js := Render("json/rooms")
	mustContain(t, js, `"id":"tavern"`)
	mustContain(t, js, `"gated":false`)
	mustContain(t, js, `"layout":"theme=tavern;props=table,fireplace;actions=checkin"`)
	mustContain(t, js, `"tags":["cozy","social"]`)
	mustContain(t, js, `"owner":"`+alice.String()+`"`)
}

func TestUnknownPage(t *testing.T) {
	mustContain(t, Render("nope"), "Not found")
}
