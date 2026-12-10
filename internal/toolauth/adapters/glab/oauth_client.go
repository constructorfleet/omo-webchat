package glab

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"syscall"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

// newOAuthClient returns the client for the GitLab host a user names. Private
// network addresses stay reachable because self-hosted GitLab often lives
// there, but the client never connects to loopback, link-local (cloud
// metadata), unspecified or multicast addresses, and never follows a redirect.
func newOAuthClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DialContext = (&net.Dialer{
		Timeout: 10 * time.Second, KeepAlive: 30 * time.Second, Control: refuseInternalAddress,
	}).DialContext
	return &http.Client{
		Timeout: 15 * time.Second, Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// refuseInternalAddress runs after name resolution, so it judges the address
// actually dialed rather than the name the user typed.
func refuseInternalAddress(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return fmt.Errorf("%w: dial address %q: %w", toolauth.ErrInvalid, address, err)
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return fmt.Errorf("%w: dial address %q: %w", toolauth.ErrInvalid, address, err)
	}
	ip = ip.Unmap()
	if ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsInterfaceLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return fmt.Errorf("%w: GitLab host resolves to disallowed address %s", toolauth.ErrInvalid, ip)
	}
	return nil
}
