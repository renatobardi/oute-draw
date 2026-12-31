# Local development needs Go, Node and a Postgres with a schema the role can write to.
DEV_DB ?= postgres://app_draw_dev:dev@127.0.0.1:5433/postgres

.PHONY: web build test check vuln dev

web: ## build the web app into web/dist (embedded by the Go binary)
	cd web && npm ci --ignore-scripts && npm run build

build: web ## the single binary, web app included
	CGO_ENABLED=0 go build -trimpath -o bin/oute-draw ./cmd/oute-draw

# One process per package here, where CI spreads internal/dsl over four machines of 20 min each
# (.github/workflows/ci.yml): the time limit tests of the language alone take 15 min on a busy machine.
test: ## Go tests; the server suite needs DRAW_TEST_DATABASE_URL
	DRAW_TEST_DATABASE_URL=$${DRAW_TEST_DATABASE_URL:-$(DEV_DB)} go test -race -timeout 40m ./...

check: ## everything CI checks
	test -z "$$(gofmt -l .)"
	go vet ./...
	bash -n ops/provision_lxc.sh ops/firewall_rehearsal.sh scripts/image-smoke.sh scripts/govulncheck.sh scripts/server-tests.sh scripts/browser-check/navegadores.sh e2e/ci.sh
	cd web && npm run build && npm test
	$(MAKE) test

vuln: ## what the Vulnerabilidades workflow checks; needs the network, and the Dockerfile's Go line (or `--docker`)
	bash scripts/govulncheck.sh $(GOVULNCHECK_ARGS)
	node scripts/npm-audit.mjs

dev: ## API on :8080 signed in as an admin; run `npm run dev` in web/ for the UI on :5173
	DRAW_AUTH_MODE=dev DRAW_DATABASE_URL=$(DEV_DB) DRAW_LISTEN=127.0.0.1:8080 go run ./cmd/oute-draw
