import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router";
import { api, dataOrThrow } from "../../api";
import { PageShell } from "../../ui/PageShell";
import styles from "./Admin.module.css";

/** Which release of the server is running; it changes only on a deploy. */
const serverInfoQuery = queryOptions({
  queryKey: ["server"],
  queryFn: async () => dataOrThrow(await api.GET("/server")),
  staleTime: Infinity,
});

const SECTIONS = [
  { id: "quests", label: "Quests" },
  { id: "puzzles", label: "Puzzles" },
  { id: "users", label: "Users" },
  { id: "teams", label: "Teams" },
];

/**
 * The frame of administrators' screens: a wider page, with a way between the
 * lists.
 */
export function AdminFrame({ children }: { children: ReactNode }) {
  return (
    <PageShell wide>
      <nav className={styles.sections} aria-label="Administration">
        {SECTIONS.map(({ id, label }) => (
          <NavLink key={id} id={id} to={`/${id}`}>
            {label}
          </NavLink>
        ))}
      </nav>
      {children}
      <ServerVersion />
    </PageShell>
  );
}

/**
 * The foot of administrators' screens: which release of the server is
 * running, from the server itself, so it's right just after a deploy even
 * if the browser kept an older copy of these pages. A later commit, as from
 * main, has the last release's version, so it says it's after that one.
 * Nothing if the server won't say.
 */
function ServerVersion() {
  const server = useQuery(serverInfoQuery);
  const info = server.data;
  if (typeof info?.version !== "string") {
    return null;
  }
  return (
    <footer className={styles.serverVersion}>
      {info.release
        ? `Quest Offscreen server ${info.version}`
        : `Quest Offscreen server: unreleased, after ${info.version}`}{" "}
      ({info.commit.slice(0, 7)}), API {info.apiVersion}
    </footer>
  );
}

/** The administrators' screens' route, showing each in the frame. */
export function AdminLayout() {
  return (
    <AdminFrame>
      <Outlet />
    </AdminFrame>
  );
}
