/** TwoTable top bar: serif wordmark, tagline, then your name and nav, or Sign in for readers. */

export type WallRoute = 'wall' | 'me' | 'join' | 'signup';

interface HeaderProps {
  route: WallRoute;
  signedIn: boolean;
  displayName: string;
  signingIn: boolean;
  onSignIn: () => void;
}

export function Header({ route, signedIn, displayName, signingIn, onSignIn }: HeaderProps) {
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
            <a
              className={onMe ? 'wall-nav-link is-active' : 'wall-nav-link'}
              href="/#/me"
              aria-current={onMe ? 'page' : undefined}
            >
              My posts
            </a>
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
