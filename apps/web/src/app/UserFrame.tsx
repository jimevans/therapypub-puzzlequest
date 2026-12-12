import { type ReactNode, Suspense, lazy } from "react";
import { isAdministrator, useSession } from "../session";
import { PageShell } from "../ui/PageShell";

// Administrators download the frame of their screens only when they need it.
const AdminFrame = lazy(async () => ({
  default: (await import("../screens/admin/AdminLayout")).AdminFrame,
}));

/**
 * The frame of a user's pages, which players and administrators share: for
 * an administrator, the frame of their screens, with its way back to the
 * lists, as the users list links here; for anyone else, the usual one.
 */
export function UserFrame({ children }: { children: ReactNode }) {
  const session = useSession();

  if (session.isPending) {
    return <PageShell />;
  }
  return isAdministrator(session.data?.user) ? (
    <Suspense fallback={<PageShell wide />}>
      <AdminFrame>{children}</AdminFrame>
    </Suspense>
  ) : (
    <PageShell>{children}</PageShell>
  );
}
