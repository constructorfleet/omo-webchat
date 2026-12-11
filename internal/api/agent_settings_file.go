package api

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

func readAgentSettingsAt(home string) (accounts.AgentSettings, error) {
	settings, root, err := openAgentSettings(home)
	if err != nil || root == nil {
		return settings, err
	}
	defer root.Close()
	if !settings.Exists {
		return settings, nil
	}
	content, err := readOmoConfigFile(root, filepath.Base(settings.Path))
	if err != nil {
		return accounts.AgentSettings{}, err
	}
	settings.Content = string(content)
	settings.Revision = omoconfig.Revision(content, true)
	return settings, nil
}

func writeAgentSettingsAt(home string, request omoConfigSaveRequest) (accounts.AgentSettings, error) {
	current, root, err := openAgentSettings(home)
	if err != nil {
		return accounts.AgentSettings{}, err
	}
	if root != nil {
		defer root.Close()
	}
	if current.Exists {
		content, err := readOmoConfigFile(root, filepath.Base(current.Path))
		if err != nil {
			return accounts.AgentSettings{}, err
		}
		current.Content = string(content)
		current.Revision = omoconfig.Revision(content, true)
	}
	if current.Revision != request.Revision {
		return accounts.AgentSettings{}, omoconfig.ErrConflict
	}
	if root == nil {
		root, err = createAgentSettingsRoot(home)
		if err != nil {
			return accounts.AgentSettings{}, err
		}
		defer root.Close()
	}
	if err := writeFileAtomicAt(atomicFileDestination{
		root: root, path: filepath.Base(current.Path), mode: 0o600,
	}, []byte(request.Content)); err != nil {
		return accounts.AgentSettings{}, err
	}
	return accounts.AgentSettings{
		Path: current.Path, Exists: true, Content: request.Content,
		Revision: omoconfig.Revision([]byte(request.Content), true),
	}, nil
}

func openAgentSettings(home string) (accounts.AgentSettings, *os.Root, error) {
	defaultPath := filepath.Join(home, ".omo", "agent", "settings.json")
	homeRoot, err := os.OpenRoot(home)
	if err != nil {
		return accounts.AgentSettings{}, nil, err
	}
	defer homeRoot.Close()
	omoInfo, err := homeRoot.Lstat(".omo")
	if errors.Is(err, fs.ErrNotExist) {
		return accounts.AgentSettings{Path: defaultPath}, nil, nil
	}
	if err != nil {
		return accounts.AgentSettings{}, nil, err
	}
	if omoInfo.Mode()&fs.ModeSymlink != 0 {
		return accounts.AgentSettings{}, nil, omoconfig.ErrSymlink
	}
	if !omoInfo.IsDir() {
		return accounts.AgentSettings{}, nil, fs.ErrInvalid
	}
	omoRoot, err := homeRoot.OpenRoot(".omo")
	if err != nil {
		return accounts.AgentSettings{}, nil, err
	}
	defer omoRoot.Close()
	agentInfo, err := omoRoot.Lstat("agent")
	if errors.Is(err, fs.ErrNotExist) {
		return accounts.AgentSettings{Path: defaultPath}, nil, nil
	}
	if err != nil {
		return accounts.AgentSettings{}, nil, err
	}
	if agentInfo.Mode()&fs.ModeSymlink != 0 {
		return accounts.AgentSettings{}, nil, omoconfig.ErrSymlink
	}
	if !agentInfo.IsDir() {
		return accounts.AgentSettings{}, nil, fs.ErrInvalid
	}
	agentRoot, err := omoRoot.OpenRoot("agent")
	if err != nil {
		return accounts.AgentSettings{}, nil, err
	}
	name, err := agentSettingsFileNameAt(agentRoot)
	if err != nil {
		return accounts.AgentSettings{}, nil, errors.Join(err, agentRoot.Close())
	}
	path := filepath.Join(home, ".omo", "agent", name)
	info, err := agentRoot.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return accounts.AgentSettings{Path: path}, agentRoot, nil
	}
	if err != nil {
		return accounts.AgentSettings{}, nil, errors.Join(err, agentRoot.Close())
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		return accounts.AgentSettings{}, nil, errors.Join(omoconfig.ErrSymlink, agentRoot.Close())
	}
	if !info.Mode().IsRegular() {
		return accounts.AgentSettings{}, nil, errors.Join(fs.ErrInvalid, agentRoot.Close())
	}
	return accounts.AgentSettings{
		Path: path, Exists: true, Revision: "",
	}, agentRoot, nil
}

func agentSettingsFileNameAt(root *os.Root) (string, error) {
	directory, err := root.Open(".")
	if err != nil {
		return "", err
	}
	defer directory.Close()
	entries, err := directory.ReadDir(-1)
	if err != nil {
		return "", err
	}
	for _, name := range []string{"settings.jsonc", "settings.json"} {
		for _, entry := range entries {
			if entry.Name() != name {
				continue
			}
			info, err := root.Lstat(name)
			if err != nil {
				return "", err
			}
			if info.Mode()&fs.ModeSymlink != 0 {
				return "", omoconfig.ErrSymlink
			}
			if !info.Mode().IsRegular() {
				return "", fs.ErrInvalid
			}
			return name, nil
		}
	}
	return "settings.json", nil
}

func createAgentSettingsRoot(home string) (*os.Root, error) {
	homeRoot, err := os.OpenRoot(home)
	if err != nil {
		return nil, err
	}
	defer homeRoot.Close()
	for _, directory := range []string{".omo", filepath.Join(".omo", "agent")} {
		if err := homeRoot.Mkdir(directory, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
		info, err := homeRoot.Lstat(directory)
		if err != nil {
			return nil, err
		}
		if info.Mode()&fs.ModeSymlink != 0 {
			return nil, omoconfig.ErrSymlink
		}
		if !info.IsDir() {
			return nil, fs.ErrInvalid
		}
	}
	return homeRoot.OpenRoot(filepath.Join(".omo", "agent"))
}
