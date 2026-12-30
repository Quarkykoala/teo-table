/** TwoTable top bar: serif wordmark, tagline, then your name and nav, or Sign in for readers. */

import type { MouseEvent } from 'react';
import { InvitePopover } from './InvitePopover';

export type WallRoute = 'wall' | 'me' | 'join' | 'prompt' | 'table' | 'map' | 'overlap' | 'privacy' | 'terms';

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
  onNavigateWall: () => void;
  onNavigateTable: () => void;
  onNavigateMap: () => void;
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
  onNavigateWall,
  onNavigateTable,
  onNavigateMap,
}: HeaderProps) {
  const onWall = route === 'wall';
  const onMe = route === 'me';
  const onTable = route === 'table';

  const handleClick =
    (navigate: () => void) =>
    (event: MouseEvent<HTMLAnchorElement>): void => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      navigate();
    };
  const handleWallClick = handleClick(onNavigateWall);

  return (
    <header className="wall-header">
      <div className="wall-header-inner">
        <div className="wall-brand">
          <a className="wall-title" href="/" onClick={handleWallClick}>
            TwoTable
          </a>
          <span className="wall-tagline">Written by people. Read by people.</span>
        </div>

        <nav className="wall-nav" aria-label="Main">
          {signedIn ? <span className="wall-user">{displayName}</span> : null}
          <a
            className={onWall ? 'wall-nav-link is-active' : 'wall-nav-link'}
            href="/"
            aria-current={onWall ? 'page' : undefined}
            onClick={handleWallClick}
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
                className={onTable ? 'wall-nav-link is-active' : 'wall-nav-link'}
                href="/table"
                aria-current={onTable ? 'page' : undefined}
                onClick={handleClick(onNavigateTable)}
              >
                Table<span className="nav-long"> for two</span>
              </a>
              <a
                className={route === 'map' ? 'wall-nav-link is-active' : 'wall-nav-link'}
                href="/map"
                aria-current={route === 'map' ? 'page' : undefined}
                onClick={handleClick(onNavigateMap)}
              >
                <span className="nav-mid">Identity </span>Map
              </a>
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
