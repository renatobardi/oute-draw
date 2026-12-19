// Package lru is a cache bounded by the bytes it holds.
package lru

import (
	"container/list"
	"sync"
)

type entry[V ~string | ~[]byte] struct {
	key string
	val V
}

// Cache evicts the least recently used entries once the total size passes max.
type Cache[V ~string | ~[]byte] struct {
	mu    sync.Mutex
	max   int
	size  int
	order *list.List
	items map[string]*list.Element
}

func New[V ~string | ~[]byte](max int) *Cache[V] {
	return &Cache[V]{max: max, order: list.New(), items: map[string]*list.Element{}}
}

func (c *Cache[V]) Get(key string) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[key]; ok {
		c.order.MoveToFront(el)
		return el.Value.(*entry[V]).val, true
	}
	var none V
	return none, false
}

// Put stores a value; one larger than half the cache is not kept.
func (c *Cache[V]) Put(key string, val V) {
	if len(val) > c.max/2 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[key]; ok {
		c.size -= len(el.Value.(*entry[V]).val)
		c.order.Remove(el)
	}
	c.items[key] = c.order.PushFront(&entry[V]{key, val})
	c.size += len(val)
	for c.size > c.max {
		last := c.order.Back()
		e := last.Value.(*entry[V])
		c.order.Remove(last)
		delete(c.items, e.key)
		c.size -= len(e.val)
	}
}
