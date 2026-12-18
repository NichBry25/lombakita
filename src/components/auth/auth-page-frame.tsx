import type { ReactNode } from "react";

// One column centred on the page background, with no panel beside it and no box around it.
export function AuthPageFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <section className="auth-card">{children}</section>
    </main>
  );
}
