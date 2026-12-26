// Command oute-draw serves the oute whiteboard: API, collaboration and web app.
package main

import (
	"bufio"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/renatobardi/oute-draw/internal/config"
	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/server"
	"github.com/renatobardi/oute-draw/internal/store"
	"github.com/renatobardi/oute-draw/internal/svgicon"
	"github.com/renatobardi/oute-draw/web"
)

func main() {
	// The image has no shell or curl: the container healthcheck is the binary itself.
	if len(os.Args) > 1 && os.Args[1] == "-healthcheck" {
		os.Exit(healthcheck())
	}
	// An uploaded icon is painted by the binary running itself (internal/svgicon).
	if len(os.Args) > 1 && os.Args[1] == svgicon.ChildArg {
		os.Exit(svgicon.RunChild(os.Args[2:], os.Stdin, os.Stdout))
	}
	// So is the picture of a drawing (internal/raster).
	if len(os.Args) > 1 && os.Args[1] == raster.ChildArg {
		os.Exit(raster.RunChild(os.Args[2:], os.Stdin, os.Stdout))
	}
	// So is the diagram language (internal/dsl).
	if len(os.Args) > 1 && os.Args[1] == dsl.ChildArg {
		os.Exit(dsl.RunChild(os.Args[2:], os.Stdin, os.Stdout))
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	// -format status|check|up|down: the stored element format (docs/deploy.md).
	if len(os.Args) > 1 && os.Args[1] == "-format" {
		if err := format(log, os.Args[2:]); err != nil {
			log.Error("fatal", "err", err)
			os.Exit(1)
		}
		return
	}
	// -access-log: what is kept of the accesses of one account (docs/auditoria.md).
	if len(os.Args) > 1 && os.Args[1] == "-access-log" {
		if err := accessLog(os.Stdin, os.Stdout); err != nil {
			log.Error("fatal", "err", err)
			os.Exit(1)
		}
		return
	}
	// -links status|clear|restore: the link tokens from before #291 (docs/deploy.md).
	if len(os.Args) > 1 && os.Args[1] == "-links" {
		if err := links(log, os.Args[2:]); err != nil {
			log.Error("fatal", "err", err)
			os.Exit(1)
		}
		return
	}
	if err := run(log); err != nil {
		log.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func healthcheck() int {
	addr := os.Getenv("DRAW_LISTEN")
	if addr == "" {
		addr = ":8080"
	}
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return 1
	}
	client := http.Client{Timeout: 4 * time.Second}
	res, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return 1
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func format(log *slog.Logger, args []string) error {
	if len(args) != 1 {
		return errors.New("usage: oute-draw -format status|check|up|down")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	st, err := store.Open(ctx, cfg.DatabaseURL, cfg.DBSchema)
	if err != nil {
		return err
	}
	defer st.Close()
	rep, err := st.Format(ctx, args[0])
	if err != nil {
		return err
	}
	log.Info("format "+args[0], "model", rep.Model, "scenes", rep.Scenes, "versions", rep.Versions, "elements", rep.Elements)
	return nil
}

// accessLog reads an e-mail address from in and writes, as CSV, the accesses kept of that
// account. The address comes by stdin so that it stays out of the list of processes and of
// the history of the shell.
func accessLog(in io.Reader, out io.Writer) error {
	line, err := bufio.NewReader(io.LimitReader(in, 1<<10)).ReadString('\n')
	if err != nil && err != io.EOF {
		return err
	}
	email := strings.TrimSpace(line)
	if !strings.Contains(email, "@") {
		return errors.New("usage: oute-draw -access-log, with one e-mail address on the standard input")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	st, err := store.Open(ctx, cfg.DatabaseURL, cfg.DBSchema)
	if err != nil {
		return err
	}
	defer st.Close()
	list, err := st.AccessOf(ctx, server.AccountKey(cfg.Secret, email))
	if err != nil {
		return err
	}
	w := csv.NewWriter(out)
	_ = w.Write([]string{"data_hora_utc", "ip"})
	for _, a := range list {
		ip := a.IP.String()
		if a.IP.IsSingleIP() {
			ip = a.IP.Addr().String()
		}
		_ = w.Write([]string{a.At.UTC().Format(time.RFC3339), ip})
	}
	w.Flush()
	return w.Error()
}

func links(log *slog.Logger, args []string) error {
	if len(args) != 1 {
		return errors.New("usage: oute-draw -links status|clear|restore")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	st, err := store.Open(ctx, cfg.DatabaseURL, cfg.DBSchema)
	if err != nil {
		return err
	}
	defer st.Close()
	rep, err := st.WithSecret(cfg.Secret).LinkTokens(ctx, args[0])
	if err != nil {
		return err
	}
	log.Info("links "+args[0], "clear", rep.Clear, "sealed", rep.Sealed, "unreadable", rep.Unreadable, "clear_revoked", rep.ClearRevoked)
	return nil
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	st, err := store.Open(ctx, cfg.DatabaseURL, cfg.DBSchema)
	if err != nil {
		return err
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		return err
	}
	if clear, err := st.InTheClear(ctx); err == nil && clear {
		log.Warn("the connection to the database has no TLS: add sslmode=require to DRAW_DATABASE_URL if the server has it (docs/deploy.md)")
	}
	// One workspace for now, the one everything from before belongs to: the app works
	// inside it. Each request will say its own when the routes carry a workspace (#276).
	ws, err := st.FirstWorkspace(ctx)
	if err != nil {
		return fmt.Errorf("first workspace: %w", err)
	}
	st = st.In(ws)

	if n, err := st.ClearLinkTokens(ctx); err != nil {
		log.Error("count clear link tokens", "err", err)
	} else if n > 0 {
		log.Warn("link tokens from before #291 are still in the clear: run -links clear once this image is settled (docs/deploy.md)", "tokens", n)
	}

	go prune(ctx, st, retention(cfg.Retention), log)

	app := server.New(cfg, st, web.Dist(), log)
	go app.RunMailer(ctx)
	if m := cfg.SMTP.Missing(); len(m) > 0 {
		log.Warn("e-mail das menções desligado: faltam variáveis", "faltam", m)
	} else if !cfg.SMTP.Enabled() {
		log.Warn("DRAW_SMTP_HOST e DRAW_SMTP_FROM não estão definidas: e-mail das menções desligado, vale só o aviso no app")
	}
	if err := cfg.CheckExposure(); err != nil {
		return err
	}
	srv := server.NewHTTPServer(cfg.Listen, app.Handler())
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("listening", "addr", cfg.Listen, "auth", cfg.AuthMode)
	if cfg.AuthMode == "dev" {
		log.Warn("DRAW_AUTH_MODE=dev signs everyone in as an admin; never expose this to a network")
	}

	if cfg.AuthMode == "proxy" && len(cfg.ProxySecret) == 0 {
		log.Warn("DRAW_PROXY_SECRET is not set: whoever reaches the app without the login proxy says who they are (docs/deploy.md)")
	}
	if cfg.AuthMode == "proxy" && os.Getenv("DRAW_TRUSTED_PROXIES") == "" {
		log.Warn("DRAW_TRUSTED_PROXIES is not set: the limits per address count the proxy in front as one visitor (docs/limites.md)")
	}
	if cfg.AuthMode == "proxy" && cfg.EmailsFile == "" && cfg.Signup != "open" {
		log.Warn("DRAW_EMAILS_FILE is not set: API tokens keep working for people taken out of emails.txt")
	}

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil && !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return nil
}

// auditKeep is how long the trail of API calls is kept.
const auditKeep = 90 * 24 * time.Hour

func retention(r config.Retention) store.Retention {
	const day = 24 * time.Hour
	return store.Retention{
		Trash:        time.Duration(r.TrashDays) * day,
		AutoVersions: time.Duration(r.AutoVersionDays) * day,
		RevokedLinks: time.Duration(r.RevokedLinkDays) * day,
		UnusedImages: time.Duration(r.UnusedImageDays) * day,
	}
}

// prune deletes, once a day and at the start, what is past the time it is kept.
func prune(ctx context.Context, st *store.Store, keep store.Retention, log *slog.Logger) {
	tick := time.NewTicker(24 * time.Hour)
	defer tick.Stop()
	for {
		if n, err := st.PruneCalls(ctx, auditKeep); err != nil && ctx.Err() == nil {
			log.Error("prune api calls", "err", err)
		} else if n > 0 {
			log.Info("pruned api calls", "rows", n)
		}
		if n, err := st.PurgeWorkspaces(ctx, server.WorkspaceGrace); err != nil && ctx.Err() == nil {
			log.Error("purge deleted workspaces", "err", err)
		} else if n > 0 {
			log.Info("purged deleted workspaces", "workspaces", n)
		}
		if n, err := st.PruneInvites(ctx); err != nil && ctx.Err() == nil {
			log.Error("prune invites", "err", err)
		} else if n > 0 {
			log.Info("pruned expired invites", "rows", n)
		}
		if n, err := st.PruneClients(ctx, server.OAuthUnapproved, server.OAuthIdle); err != nil && ctx.Err() == nil {
			log.Error("prune oauth clients", "err", err)
		} else if n > 0 {
			log.Info("pruned oauth clients nobody uses", "rows", n)
		}
		if events, accesses, err := st.PruneTrails(ctx); err != nil && ctx.Err() == nil {
			log.Error("prune audit and access log", "err", err)
		} else if events+accesses > 0 {
			log.Info("pruned audit and access log", "events", events, "accesses", accesses)
		}
		if p, err := st.Purge(ctx, keep); err != nil && ctx.Err() == nil {
			log.Error("purge by retention", "err", err)
		} else if p != (store.Purged{}) {
			log.Info("purged by retention", "drawings", p.Drawings, "autoVersions", p.Versions, "revokedLinks", p.Links)
		}
		// After Purge: a version that just left no longer holds its images.
		if keep.UnusedImages > 0 {
			if p, err := st.PruneFiles(ctx, keep.UnusedImages); err != nil && ctx.Err() == nil {
				log.Error("prune unused images", "err", err)
			} else if p.Files > 0 {
				log.Info("pruned unused images", "files", p.Files, "bytes", p.Bytes)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
