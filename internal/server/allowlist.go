package server

import (
	"encoding/csv"
	"fmt"
	"os"
	"strings"
)

// listed reports whether email is still in the list of who may sign in, the file the
// login proxy reads. A token skips the proxy, so the app has to ask the same list. It
// is read on every call: taking someone out counts from the next one. With no file
// configured, or with signup open, there is no list to ask: membership is what counts.
func (s *Server) listed(email string) (bool, error) {
	if s.cfg.EmailsFile == "" || s.cfg.Signup == "open" {
		return true, nil
	}
	f, err := os.Open(s.cfg.EmailsFile)
	if err != nil {
		return false, fmt.Errorf("emails file: %w", err)
	}
	defer f.Close()
	// CSV, "#" comments and the address in the first column, as in oauth2-proxy. One
	// difference: it refuses the whole file when the lines differ in number of columns,
	// and this accepts it. Either way, an address that is not in the file is not listed.
	r := csv.NewReader(f)
	r.Comment, r.TrimLeadingSpace, r.FieldsPerRecord = '#', true, -1
	records, err := r.ReadAll()
	if err != nil {
		return false, fmt.Errorf("emails file: %w", err)
	}
	for _, rec := range records {
		if strings.ToLower(strings.TrimSpace(rec[0])) == email {
			return true, nil
		}
	}
	return false, nil
}
