import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui";
import { ErrorState } from "./error-state";

export interface RouteErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Catches unexpected rendering errors within route subtrees so the
 * global navigation shell stays responsive and users can recover cleanly.
 */
export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  override state: RouteErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || "An unexpected interface error occurred.",
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error details are surfaced cleanly via state without leaking sensitive context to console.
  }

  override componentDidUpdate(prevProps: RouteErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: null });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
        <div className="w-full max-w-[520px]">
          <ErrorState
            title="Something went wrong"
            description={
              this.state.errorMessage ??
              "This view encountered an unexpected error. Your saved workflows and data are safe."
            }
            action={
              <>
                <Button variant="primary" onClick={this.handleReset}>
                  Try again
                </Button>
                <Button asChild variant="secondary">
                  <Link to="/">Back to Overview</Link>
                </Button>
              </>
            }
          />
        </div>
      </main>
    );
  }
}
