// Package api implements the HTTP API, WebSocket bridge, and static serving.
package api

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/credentials"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/defaults"
	"github.com/DevNewbie1826/omo-webchat/internal/engines"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/rpcwatch"
	"github.com/DevNewbie1826/omo-webchat/internal/sendqueue"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

const maxChatLifecycleGenerationRecords = 1024

type chatLifecycleGenerationRecord struct {
	chatID     string
	generation uint64
}

// Server holds the single v2 stack shared by all HTTP handlers.
type Server struct {
	cfg                *config.Config
	cursors            *cursorstore.Store
	runtimes           *workspaceruntime.Service
	sessions           *auth.SessionStore
	sharedCredentials  *credentials.Store
	defaultOmoConfig   *defaults.Store
	providerLogins     *ProviderLoginManager
	legacyImportReport *LegacyImportReport
	oidc               *oidcLogin
	identities         *identity.Store
	authorizer         *identity.Authorizer
	userAccounts       UserAccounts
	supervisor         privhelper.Client
	resources          ResourceController
	resourceRestarter  ResourceRestarter
	sshKeys            SSHKeyController
	homeFiles          HomeFileController
	terminals          *terminalHub
	omoConfigs         OmoConfigController
	agentSettings      AgentSettingsController
	nativeConfigs      NativeConfigController
	// omoHome holds the single engine's ~/.omo outside multi-user mode.
	omoHome            string
	omoConfigMu        sync.Mutex
	agentSettingsMu    sync.Mutex
	tools              ToolController
	toolAuth           ToolAuthController
	toolAuthCatalog    *toolauth.Service
	toolHTTP           *http.Client
	projectLifecycle   projectLifecycle
	manager            *session.Manager
	enginePool         *engines.Pool
	sharedExecution    *session.SharedStore
	sharedCheckpoint   bool
	rpcWatcher         *rpcwatch.Watcher
	engineWatchMu      sync.Mutex
	engineWatchers     map[string]*engineWatcher
	engineSnapshots    map[string][]rpcwatch.Session
	unassignedLogged   map[string]bool
	restartBudget      time.Duration
	runningEngineUsers func() []string
	restartUserEngine  func(context.Context, string) (string, string, error)
	restartJobMu       sync.Mutex
	restartJobs        map[string]*restartJob
	queue              *sendqueue.Store
	bridge             http.Handler
	logger             *slog.Logger
	ctx                context.Context
	now                func() time.Time
	managedByImage     bool

	// Installation updates and engine restarts replace the same binary, so
	// both endpoints single-flight on one mutex and never overlap.
	updateMu         sync.Mutex
	installedVersion func(context.Context) (string, error)
	// restartEngine stops every owned supervisor, retires an engine this
	// server does not own by terminating its whole process group,
	// re-establishes the shared client transport so the reconnect hook spawns
	// a successor engine, and reports the negotiated engine version before
	// and after the swap.
	// finished closes when the sequence ends, even after a caller timeout;
	// nil means the call completed synchronously.
	restartEngine func(ctx context.Context) (before, after string, finished <-chan struct{}, err error)

	chatLifecycleMu             sync.Mutex
	adoptionMu                  sync.Mutex
	activityCheck               sessionActivityCheck
	chatLifecycleGeneration     sync.Map
	chatLifecycleGenerationFIFO []chatLifecycleGenerationRecord
	chatDeleting                map[string]bool
}

// Option configures optional API dependencies while preserving New's stack
// constructor for existing callers.
type Option func(*Server)

// WithIdentity injects identity persistence and project authorization.
func WithIdentity(store *identity.Store, authorizer *identity.Authorizer) Option {
	return func(server *Server) {
		server.identities = store
		server.authorizer = authorizer
		if server.now == nil {
			server.now = time.Now
		}
	}
}

// WithSharedCredentials injects the shared provider credential store.
func WithSharedCredentials(store *credentials.Store) Option {
	return func(server *Server) {
		server.sharedCredentials = store
	}
}

// WithDefaultOmoConfig injects the admin-managed default user OmO config.
func WithDefaultOmoConfig(store *defaults.Store) Option {
	return func(server *Server) {
		server.defaultOmoConfig = store
	}
}

// WithProviderLoginManager injects per-user provider login operations.
func WithProviderLoginManager(manager *ProviderLoginManager) Option {
	return func(server *Server) {
		server.providerLogins = manager
	}
}

// WithLegacyImportReport injects the persisted startup import report.
func WithLegacyImportReport(report *LegacyImportReport) Option {
	return func(server *Server) {
		server.legacyImportReport = report
	}
}

// WithUserAccounts injects the multi-user OS account manager; password-only
// mode leaves it nil and user management touches only identity state.
func WithUserAccounts(accounts UserAccounts) Option {
	return func(server *Server) {
		if accounts != nil {
			server.userAccounts = accounts
		}
	}
}

func WithEnginePool(pool *engines.Pool) Option {
	return func(server *Server) {
		server.enginePool = pool
	}
}

func withSharedExecution(store *session.SharedStore, checkpointCapability bool) Option {
	return func(server *Server) {
		server.sharedExecution = store
		server.sharedCheckpoint = checkpointCapability
	}
}

// WithSupervisor injects the privileged file-operation client.
func WithSupervisor(supervisor privhelper.Client) Option {
	return func(server *Server) {
		server.supervisor = supervisor
	}
}

func WithResourceController(resources ResourceController, restarter ResourceRestarter) Option {
	return func(server *Server) {
		server.resources = resources
		server.resourceRestarter = restarter
	}
}

// WithHomeFiles injects the multi-user home browser; password-only mode
// leaves it nil and the home routes answer 404.
func WithHomeFiles(homeFiles HomeFileController) Option {
	return func(server *Server) { server.homeFiles = homeFiles }
}

// WithTerminals enables the web terminal routes; without it they answer 404.
func WithTerminals(opener TerminalOpener) Option {
	return func(server *Server) { server.terminals = newTerminalHub(opener) }
}

func WithSSHKeys(keys SSHKeyController) Option {
	return func(server *Server) {
		server.sshKeys = keys
	}
}

// WithOmoConfig sets multi-user config editing and the server user's home.
func WithOmoConfig(configs OmoConfigController, home string) Option {
	return func(server *Server) {
		server.omoConfigs = configs
		server.omoHome = home
	}
}

// WithAgentSettings injects the multi-user agent settings controller.
func WithAgentSettings(settings AgentSettingsController) Option {
	return func(server *Server) {
		server.agentSettings = settings
	}
}

// WithNativeConfigs injects account-owned native MCP/LSP configuration storage.
func WithNativeConfigs(configs NativeConfigController) Option {
	return func(server *Server) { server.nativeConfigs = configs }
}

func WithTools(tools ToolController) Option {
	return func(server *Server) {
		server.tools = tools
	}
}

func WithToolAuth(toolAuth ToolAuthController) Option {
	return func(server *Server) {
		server.toolAuth = toolAuth
	}
}

func WithToolAuthCatalog(catalog *toolauth.Service) Option {
	return func(server *Server) {
		server.toolAuthCatalog = catalog
	}
}

func WithProjectLifecycle(lifecycle projectLifecycle) Option {
	return func(server *Server) {
		if lifecycle != nil {
			server.projectLifecycle = lifecycle
		}
	}
}

// WithClock supplies the API server's time source.
func WithClock(now func() time.Time) Option {
	return func(server *Server) {
		server.now = now
	}
}

// New creates the API server around the required v2 stack.
func New(ctx context.Context, cfg *config.Config, cursors *cursorstore.Store, sessions *auth.SessionStore, manager *session.Manager, bridge http.Handler, logger *slog.Logger, options ...Option) *Server {
	binary := os.Getenv("CHAT_PI_BINARY")
	server := &Server{
		ctx: ctx, cfg: cfg, cursors: cursors, sessions: sessions, manager: manager, bridge: bridge, logger: logger, activityCheck: observeSessionActivity, chatDeleting: make(map[string]bool), projectLifecycle: noopProjectLifecycle{},
		installedVersion: func(context.Context) (string, error) { return omorpc.InstalledVersion(binary) },
		managedByImage:   os.Getenv("TH_MANAGED_BY_IMAGE") == "1",
	}
	for _, option := range options {
		option(server)
	}
	return server
}
