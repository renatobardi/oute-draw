package lru

import (
	"strings"
	"sync"
	"testing"
)

func TestCache(t *testing.T) {
	c := New[string](100)
	c.Put("a", strings.Repeat("a", 40))
	c.Put("b", strings.Repeat("b", 40))
	if _, ok := c.Get("a"); !ok { // a is now the most recent
		t.Fatal("a is missing")
	}
	c.Put("c", strings.Repeat("c", 40)) // 120 bytes: b, the least recent, goes
	if _, ok := c.Get("b"); ok {
		t.Error("b stayed")
	}
	for _, k := range []string{"a", "c"} {
		if _, ok := c.Get(k); !ok {
			t.Errorf("%s is missing", k)
		}
	}
	// A value larger than half the cache is not kept, and does not push the rest out.
	c.Put("big", strings.Repeat("x", 51))
	if _, ok := c.Get("big"); ok {
		t.Error("an oversize value was kept")
	}
	if _, ok := c.Get("a"); !ok {
		t.Error("a was pushed out")
	}
	// Replacing a key keeps the size right.
	c.Put("a", "short")
	c.Put("d", strings.Repeat("d", 50))
	if _, ok := c.Get("a"); !ok {
		t.Error("a was pushed out after being replaced")
	}
	if got, _ := c.Get("a"); got != "short" {
		t.Errorf("a = %q", got)
	}
	if _, ok := c.Get("none"); ok {
		t.Error("a key that was never set")
	}
}

func TestCacheBytes(t *testing.T) {
	c := New[[]byte](10)
	c.Put("k", []byte("12345"))
	if got, ok := c.Get("k"); !ok || string(got) != "12345" {
		t.Errorf("%q %v", got, ok)
	}
}

func TestCacheConcurrent(t *testing.T) {
	c := New[string](1000)
	var wait sync.WaitGroup
	for i := range 16 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			for j := range 500 {
				k := string(rune('a' + (i+j)%20))
				c.Put(k, strings.Repeat(k, 1+j%50))
				c.Get(k)
			}
		}()
	}
	wait.Wait()
}
