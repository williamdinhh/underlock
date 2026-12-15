import { Component } from 'react';
import type { ReactNode } from 'react';

export function BenchFallback() {
  return <div className="bench-fallback" role="status"><p>3D view unavailable. Every part is still playable from the controls below.</p></div>;
}

export class BenchBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <BenchFallback/> : this.props.children;
  }
}
