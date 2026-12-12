/** Dependency-free root React Error Boundary for unrecoverable render failures. */

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled render error:', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="wall-app">
        <main className="wall-main">
          <div className="wall-column">
            <section className="box" role="alert" aria-live="assertive">
              <h1 className="box-head">Something went wrong</h1>
              <div className="box-body">
                <p>
                  TwoTable ran into an unexpected error while displaying this page. You can reload
                  the page or head back to the wall.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginTop: '1.25rem' }}>
                  <button type="button" className="button-primary" onClick={this.handleReload}>
                    Reload page
                  </button>
                  <a href="/#/" className="button-secondary" onClick={this.handleGoHome}>
                    Go to the wall
                  </a>
                </div>
              </div>
            </section>
          </div>
        </main>
      </div>
    );
  }
}
