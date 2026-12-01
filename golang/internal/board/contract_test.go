package board

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestSharedValidation(t *testing.T) {
	data, err := os.ReadFile("../../../shared/validation-cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, Kind string
		Signup     bool
		Input      any
		Errors     map[string]string
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			fields, _ := tc.Input.(map[string]any)
			var got map[string]string
			if tc.Kind == "post" {
				got = validatePost(fields)
			} else {
				got = validateAuth(fields, tc.Signup)
			}
			if !reflect.DeepEqual(got, tc.Errors) {
				t.Fatalf("got %v, want %v", got, tc.Errors)
			}
		})
	}
}
