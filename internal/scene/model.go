package scene

import "encoding/json"

// The oute drawing model. Stored elements and `.draw` files use these names; the
// canvas engine's own shape only exists at the edges (see adapter.go).
//
// The structs describe the schema and are what an uploaded file is validated
// against. Conversion and merge work on the raw objects, so a field the server
// does not know is never lost.

const (
	// DocumentType and SchemaVersion identify a `.draw` file.
	DocumentType  = "oute-draw"
	SchemaVersion = 1
)

// Role is what a node stands for in the diagram; it decides its colours.
type Role string

// KindSlide is the element that frames one slide of the presentation.
const KindSlide = "slide"

// Element is one shape, text, connector, image or slide.
type Element struct {
	ID      string   `json:"id"`
	Kind    string   `json:"kind"`
	X       float64  `json:"x"`
	Y       float64  `json:"y"`
	Width   float64  `json:"width"`
	Height  float64  `json:"height"`
	Angle   float64  `json:"angle"`
	Version float64  `json:"version"`
	Nonce   float64  `json:"nonce"`
	Order   *string  `json:"order"`
	Deleted bool     `json:"deleted"`
	Updated float64  `json:"updated"`
	Role    Role     `json:"role"`
	Groups  []string `json:"groups"` // innermost group first
	SlideID *string  `json:"slideId"`
	Name    *string  `json:"name"`
	Link    *string  `json:"link"`
	Locked  bool     `json:"locked"`
	// SlideIndex is the position of a slide in the presentation. It only travels in
	// files: once imported, the order belongs to the scene.
	SlideIndex *int            `json:"slideIndex"`
	Style      *Style          `json:"style"`
	Text       *TextContent    `json:"text"`
	Connection *Connection     `json:"connection"`
	Path       *Path           `json:"path"`
	Image      *Image          `json:"image"`
	Bound      json.RawMessage `json:"bound"`
	// Custom and Ext carry what the model has no name for.
	Custom json.RawMessage            `json:"custom"`
	Ext    map[string]json.RawMessage `json:"ext"`

	// Gap is where a picture leaves an arrow undrawn, for the label on it (x, y, width,
	// height). It is worked out when painting (internal/render), never stored.
	Gap *[4]float64 `json:"-"`
}

// Style is how an element is painted.
type Style struct {
	Stroke      string          `json:"stroke"`
	Fill        string          `json:"fill"`
	FillStyle   string          `json:"fillStyle"`
	StrokeWidth float64         `json:"strokeWidth"`
	StrokeStyle string          `json:"strokeStyle"`
	Roughness   float64         `json:"roughness"`
	Opacity     float64         `json:"opacity"`
	Roundness   json.RawMessage `json:"roundness"`
	Seed        float64         `json:"seed"`
}

// TextContent is the content of a text element.
type TextContent struct {
	Value      string  `json:"value"`
	Original   *string `json:"original"`
	Size       float64 `json:"size"`
	Font       float64 `json:"font"`
	Align      string  `json:"align"`
	VAlign     string  `json:"valign"`
	LineHeight float64 `json:"lineHeight"`
	AutoResize bool    `json:"autoResize"`
	Container  *string `json:"container"`
}

// Connection is what a line or arrow links, and how its ends look.
type Connection struct {
	From      json.RawMessage `json:"from"`
	To        json.RawMessage `json:"to"`
	StartHead *string         `json:"startHead"`
	EndHead   *string         `json:"endHead"`
	Elbowed   bool            `json:"elbowed"`
}

// Path is the geometry of lines and freehand strokes.
type Path struct {
	Points             [][]float64     `json:"points"`
	Pressures          []float64       `json:"pressures"`
	SimulatePressure   bool            `json:"simulatePressure"`
	LastCommittedPoint json.RawMessage `json:"lastCommittedPoint"`
}

// Image points at a file of the document.
type Image struct {
	File   *string         `json:"file"`
	Status string          `json:"status"`
	Scale  []float64       `json:"scale"`
	Crop   json.RawMessage `json:"crop"`
}

// File is an embedded image.
type File struct {
	ID            string  `json:"id"`
	MimeType      string  `json:"mimeType"`
	DataURL       string  `json:"dataURL"`
	Created       float64 `json:"created"`
	LastRetrieved float64 `json:"lastRetrieved,omitempty"`
}

// DiagramStyle holds the options that apply to the whole board.
type DiagramStyle struct {
	Color     string `json:"color,omitempty"`     // pastel | forte | contorno
	Finish    string `json:"finish,omitempty"`    // limpo | esboco
	Font      string `json:"font,omitempty"`      // inter | mono | manuscrita
	Connector string `json:"connector,omitempty"` // cotovelo | reto | arco
	TextSize  string `json:"textSize,omitempty"`  // p | m | g
}

// Group is a set of elements; Parent is empty for an outermost group.
type Group struct {
	ID     string `json:"id"`
	Parent string `json:"parent,omitempty"`
}
