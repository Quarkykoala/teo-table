/** TwoTable top bar: serif wordmark, tagline, then your name and nav, or Sign in for readers. */

import { InvitePopover } from './InvitePopover';

export type WallRoute = 'wall' | 'me' | 'join';

interface HeaderProps {
  route: WallRoute;
  signedIn: boolean;
  displayName: string;
  invitesLeft: number;
  invitesOpen: boolean;
  onInvitesOpenChange: (open: boolean) => void;
  onInvitesLeftChange: (invitesLeft: number) => void;
  signingIn: boolean;
  onSignIn: () => void;
}

export function Header({
  route,
  signedIn,
  displayName,
  invitesLeft,
  invitesOpen,
  onInvitesOpenChange,
  onInvitesLeftChange,
  signingIn,
  onSignIn,
}: HeaderProps) {
  const onWall = route === 'wall';
  const onMe = route === 'me';

  return (
    <header className="wall-header">
      <div className="wall-header-inner">
        <div className="wall-brand">
          <a className="wall-title" href="/#/">
            TwoTable
          </a>
          <span className="wall-tagline">Written by people. Read by people.</span>
        </div>

        <nav className="wall-nav" aria-label="Main">
          {signedIn ? <span className="wall-user">{displayName}</span> : null}
          <a
            className={onWall ? 'wall-nav-link is-active' : 'wall-nav-link'}
            href="/#/"
            aria-current={onWall ? 'page' : undefined}
          >
            The Wall
          </a>
          {signedIn ? (
            <>
              <InvitePopover
                invitesLeft={invitesLeft}
                open={invitesOpen}
                onOpenChange={onInvitesOpenChange}
                onInvitesLeftChange={onInvitesLeftChange}
              />
              <a
                className={onMe ? 'wall-nav-link is-active' : 'wall-nav-link'}
                href="/#/me"
                aria-current={onMe ? 'page' : undefined}
              >
                My posts
              </a>
            </>
          ) : (
            <button type="button" className="wall-signin" onClick={onSignIn} disabled={signingIn}>
              {signingIn ? 'Signing in…' : 'Sign in'}
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
