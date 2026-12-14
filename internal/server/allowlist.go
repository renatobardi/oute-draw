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
// configured there is no list to ask.
func (s *Server) listed(email string) (bool, error) {
	if s.cfg.EmailsFile == "" {
		return true, nil
	}
	f, err := os.Open(s.cfg.EmailsFile)
	if err != nil {
		return false, fmt.Errorf("emails file: %w", err)
	}
	defer f.Close()
	// Parsed as oauth2-proxy does: CSV, "#" comments, the address in the first column.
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
