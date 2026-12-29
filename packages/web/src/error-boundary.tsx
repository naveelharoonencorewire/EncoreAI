import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { logClientError } from './log';

interface Props {
  children: ReactNode;
  area: string;
}

interface State {
  message: string | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: (error as Error)?.message ?? String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    logClientError(this.props.area, (error as Error)?.message ?? String(error), info.componentStack ?? '');
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="broke">
        <strong>Something went wrong showing this.</strong>
        <span className="broke-detail">{this.state.message}</span>
        <button type="button" onClick={() => this.setState({ message: null })}>
          Try again
        </button>
      </div>
    );
  }
}
