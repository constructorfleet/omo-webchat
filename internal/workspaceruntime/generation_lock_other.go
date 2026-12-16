//go:build !linux

package workspaceruntime

func lockGeneration(Record, string) (func() error, error) {
	return nil, ErrUnsupported
}
