"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type CreatableKind = { module: string; page: string; label: string; allowed: boolean; reason: string | null };
export type Me = {
  user: { id: string; name: string };
  roles?: string[];
  departments: { id: string; name: string }[];
  permissions: string[];
  creatable: CreatableKind[];
  navigation: { module: string; pages: string[] }[];
};

const MeContext = createContext<{ me: Me | null; reload: () => Promise<void> }>({ me: null, reload: async () => {} });

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const reload = useCallback(async () => {
    try {
      const response = await fetch("/api/me", { cache: "no-store" });
      if (response.ok) setMe((await response.json()) as Me);
    } catch {
      // Leave the previous value; pages still enforce access server-side.
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return <MeContext.Provider value={{ me, reload }}>{children}</MeContext.Provider>;
}

export function useMe() {
  return useContext(MeContext);
}

/** The creatable kind for a page, if that page creates records. */
export function useCreatable(page: string): CreatableKind | undefined {
  const { me } = useMe();
  return me?.creatable.find((kind) => kind.page === page);
}
