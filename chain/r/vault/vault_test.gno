package vault

import (
	"strings"
	"testing"
	"time"

	"gno.land/r/dev/propforge"
)

const (
	alice = address("g1skl80cuz8zq3lul9pgz5pc35l2pfzgxgfpsqkx")
	bob   = address("g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj")
	carol = address("g1g3lsfxhvaqgdv4ccemwpnms4fv6t3aq3p5z6u7")
)

func resetVenue() {
	receipts = nil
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

func claimDefault(cur realm, t *testing.T) string {
	t.Helper()
	testing.SetRealm(testing.NewUserRealm(alice))
	id, err := propforge.ClaimDefault(cross(cur))
	if err != nil {
		t.Fatalf("ClaimDefault() error: %v", err)
	}
	return id
}

func TestOwnerEntersAndReceiptIsRecorded(cur realm, t *testing.T) {
	resetVenue()
	id := claimDefault(cur, t)

	ok, err := Enter(cross(cur), id)
	if err != nil || !ok {
		t.Fatalf("owner Enter() = %v, %v", ok, err)
	}
	if EntryCount() != 1 {
		t.Fatalf("EntryCount = %d, want 1", EntryCount())
	}
	r := receipts[0]
	if r.PassID != id || r.Visitor != alice || r.At != 1000 || r.StatusAtEntry != "active" {
		t.Fatalf("receipt = %+v", r)
	}
	mustContain(t, Render(""), alice.String())
	page := Render("pass/" + id)
	mustContain(t, page, "Door: **OPEN**")
	mustContain(t, page, "Reason: `owner`")
}

func TestStrangerIsRefusedAndNothingIsWritten(cur realm, t *testing.T) {
	resetVenue()
	id := claimDefault(cur, t)

	testing.SetRealm(testing.NewUserRealm(carol))
	ok, err := Enter(cross(cur), id)
	if err == nil || ok {
		t.Fatalf("stranger Enter() = %v, %v; want refusal", ok, err)
	}
	if EntryCount() != 0 {
		t.Fatal("a refused entry must not write a receipt")
	}
}

func TestUnknownPassIsRefused(cur realm, t *testing.T) {
	resetVenue()
	testing.SetRealm(testing.NewUserRealm(alice))
	if ok, err := Enter(cross(cur), "wb-999999"); err == nil || ok {
		t.Fatalf("unknown pass Enter() = %v, %v; want refusal", ok, err)
	}
	mustContain(t, Render("pass/wb-999999"), "Unknown pass")
}

func TestLendSwapsWhoMayEnter(cur realm, t *testing.T) {
	resetVenue()
	id := claimDefault(cur, t)

	testing.SetRealm(testing.NewUserRealm(alice))
	if err := propforge.Delegate(cross(cur), id, bob.String(), 60); err != nil {
		t.Fatalf("Delegate() error: %v", err)
	}

	// While lent: the delegate is in, the owner is suspended.
	testing.SetRealm(testing.NewUserRealm(bob))
	if ok, err := Enter(cross(cur), id); err != nil || !ok {
		t.Fatalf("delegate Enter() = %v, %v", ok, err)
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	if ok, err := Enter(cross(cur), id); err == nil || ok {
		t.Fatalf("suspended owner Enter() = %v, %v; want refusal", ok, err)
	}
	page := Render("pass/" + id)
	mustContain(t, page, "Status: **lent**")
	mustContain(t, page, "Reason: `delegate`")
	if EntryCount() != 1 || receipts[0].StatusAtEntry != "lent" {
		t.Fatalf("receipts = %d, first status %q", EntryCount(), receipts[0].StatusAtEntry)
	}

	// After the window: the delegate is out and the owner is back.
	setNow(1000 + 60)
	testing.SetRealm(testing.NewUserRealm(bob))
	if ok, err := Enter(cross(cur), id); err == nil || ok {
		t.Fatalf("expired delegate Enter() = %v, %v; want refusal", ok, err)
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	if ok, err := Enter(cross(cur), id); err != nil || !ok {
		t.Fatalf("owner after recall Enter() = %v, %v", ok, err)
	}
}

func TestExpiryClosesTheDoor(cur realm, t *testing.T) {
	resetVenue()
	id := claimDefault(cur, t)

	setNow(1000 + 86400 - 1)
	testing.SetRealm(testing.NewUserRealm(alice))
	if ok, err := Enter(cross(cur), id); err != nil || !ok {
		t.Fatalf("last second Enter() = %v, %v", ok, err)
	}

	setNow(1000 + 86400)
	if ok, err := Enter(cross(cur), id); err == nil || ok {
		t.Fatalf("at expiry Enter() = %v, %v; want refusal", ok, err)
	}
	page := Render("pass/" + id)
	mustContain(t, page, "Door: **CLOSED**")
	mustContain(t, page, "Status: **expired**")
	mustContain(t, page, "Reason: `expired`")
}

func TestRevokedPassIsRefused(cur realm, t *testing.T) {
	resetVenue()
	id := claimDefault(cur, t)

	testing.SetRealm(testing.NewUserRealm(alice))
	if err := propforge.Revoke(cross(cur), id); err != nil {
		t.Fatalf("Revoke() error: %v", err)
	}
	if ok, err := Enter(cross(cur), id); err == nil || ok {
		t.Fatalf("revoked Enter() = %v, %v; want refusal", ok, err)
	}
	mustContain(t, Render("pass/"+id), "Reason: `revoked`")
}

func TestScopedPassOnlyOpensItsOwnVenue(cur realm, t *testing.T) {
	resetVenue()
	testing.SetRealm(testing.NewUserRealm(alice))
	id, err := propforge.Claim(cross(cur), 3600, "propforge")
	if err != nil {
		t.Fatalf("Claim() error: %v", err)
	}
	if ok, err := Enter(cross(cur), id); err == nil || ok {
		t.Fatalf("pass scoped to propforge opened the vault: %v, %v", ok, err)
	}
	page := Render("pass/" + id)
	mustContain(t, page, "Door: **CLOSED**")
	mustContain(t, page, "Reason: `scope`")
}

func TestLayout(t *testing.T) {
	want := "theme=vault;props=chest,banner,table;actions=reward"
	if Layout() != want {
		t.Fatalf("Layout() = %q, want %q", Layout(), want)
	}
}
