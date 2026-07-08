import { create } from "zustand";

export type AuthUser = {
  account: string;
  displayName: string;
  roles: string[];
  avatarDataUrl?: string | null;
  [key: string]: unknown;
};

export type DesktopAuthSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  loggedInAt: string | null;
  user: AuthUser | null;
};

type LocalSessionPayload = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUser;
};

type LocalRefreshPayload = {
  accessToken: string;
  expiresIn: number;
};

type LocalIntrospectPayload = {
  active: boolean;
  user: AuthUser | null;
};

const AUTH_STORAGE_KEY = "myclaw-personal-auth-session";
const LEGACY_AUTH_STORAGE_KEY = "myclaw-desktop-auth-session";

const PERSONAL_TOKEN_PREFIX = "personal-";
const LEGACY_LOCAL_TOKEN_PREFIX = "guest-";
const PERSONAL_EXPIRES_IN_SECONDS = 365 * 24 * 60 * 60;

/** 判断给定 token 是否为个人版本地 token，兼容旧版本本地会话前缀。 */
function isPersonalLocalToken(token: string | undefined | null): boolean {
  return Boolean(
    token &&
      (token.startsWith(PERSONAL_TOKEN_PREFIX) || token.startsWith(LEGACY_LOCAL_TOKEN_PREFIX)),
  );
}

/** 构造个人版本地身份响应；不调用 IPC，也不依赖任何云端登录。 */
function buildPersonalSession(avatarDataUrl?: string | null): LocalSessionPayload {
  const stamp = Date.now().toString(36);
  console.info("[desktop-auth] 构造个人版本地身份", { account: "personal" });
  return {
    accessToken: `${PERSONAL_TOKEN_PREFIX}access-${stamp}`,
    refreshToken: `${PERSONAL_TOKEN_PREFIX}refresh-${stamp}`,
    expiresIn: PERSONAL_EXPIRES_IN_SECONDS,
    user: {
      account: "personal",
      displayName: "个人用户",
      roles: ["personal"],
      avatarDataUrl: avatarDataUrl ?? null,
    },
  };
}

/** 创建一份空身份会话，用作初始化与清空后的统一默认值。 */
function createEmptySession(): DesktopAuthSession {
  return {
    accessToken: "",
    refreshToken: "",
    expiresIn: 0,
    loggedInAt: null,
    user: null,
  };
}

/** 解析本地持久化的身份会话，失败时回退为空会话。 */
function parsePersistedSession(raw: string | null): DesktopAuthSession {
  if (!raw) {
    return createEmptySession();
  }
  try {
    return { ...createEmptySession(), ...JSON.parse(raw) };
  } catch {
    return createEmptySession();
  }
}

/** 把旧企业/旧版本身份收敛为个人版本地身份，同时尽量保留头像。 */
function normalizePersonalSession(session: DesktopAuthSession): DesktopAuthSession {
  if (!session.accessToken || !session.user?.account) {
    return session;
  }
  if (
    isPersonalLocalToken(session.accessToken) &&
    isPersonalLocalToken(session.refreshToken) &&
    session.user.account === "personal" &&
    session.user.roles.includes("personal")
  ) {
    return session;
  }

  const payload = buildPersonalSession(session.user.avatarDataUrl ?? null);
  return {
    accessToken: payload.accessToken,
    refreshToken: payload.refreshToken,
    expiresIn: payload.expiresIn,
    loggedInAt: new Date().toISOString(),
    user: payload.user,
  };
}

/** 计算当前会话的 access token 过期时间。 */
function resolveSessionExpiresAt(session: DesktopAuthSession): Date | null {
  if (!session.loggedInAt || !session.expiresIn) {
    return null;
  }
  const loggedInAt = Date.parse(session.loggedInAt);
  if (Number.isNaN(loggedInAt)) {
    return null;
  }
  return new Date(loggedInAt + session.expiresIn * 1000);
}

type AuthState = {
  session: DesktopAuthSession;
  hydrated: boolean;
  validationChecked: boolean;
  restoring: boolean;

  // 派生标记，每次 set 后都重新计算。
  isLoggedIn: boolean;
  isAccessTokenExpired: boolean;
  isAuthenticated: boolean;

  // 动作
  hydrateFromStorage: (force?: boolean) => void;
  persistSession: () => void;
  updateCurrentUserAvatar: (avatarDataUrl: string | null) => void;
  applyPersonalSession: (payload: LocalSessionPayload) => void;
  applyRefreshSession: (payload: LocalRefreshPayload) => void;
  clearSession: () => void;
  createPersonalSession: () => Promise<LocalSessionPayload>;
  refreshSession: () => Promise<boolean>;
  introspectSession: () => Promise<boolean>;
  applyIntrospectResult: (payload: LocalIntrospectPayload) => boolean;
  ensureAuthenticated: () => Promise<boolean>;
};

/** 根据会话状态计算本地身份派生标记。 */
function computeAuthFlags(session: DesktopAuthSession) {
  const isLoggedIn = Boolean(session.accessToken && session.user?.account);
  const expiresAt = resolveSessionExpiresAt(session);
  const isAccessTokenExpired = Boolean(expiresAt && expiresAt.getTime() <= Date.now());
  return { isLoggedIn, isAccessTokenExpired, isAuthenticated: isLoggedIn };
}

export const useAuthStore = create<AuthState>()((rawSet, get) => {
  // 包装 `set()`，确保每次状态变化后都重新计算派生标记。
  const set = (partial: Partial<AuthState> | ((state: AuthState) => Partial<AuthState>)) => {
    rawSet(partial as Parameters<typeof rawSet>[0]);
    const state = get();
    const flags = computeAuthFlags(state.session);
    if (
      state.isLoggedIn !== flags.isLoggedIn ||
      state.isAccessTokenExpired !== flags.isAccessTokenExpired ||
      state.isAuthenticated !== flags.isAuthenticated
    ) {
      rawSet(flags);
    }
  };

  return {
  session: createEmptySession(),
  hydrated: false,
  validationChecked: false,
  restoring: false,

  // 这些字段使用普通属性而不是 getter，避免 zustand 的 `Object.assign`
  // 在 set() 过程中丢失 getter 描述符；每次更新后统一重算。
  isLoggedIn: false,
  isAccessTokenExpired: false,
  isAuthenticated: false,

  hydrateFromStorage(force = false) {
    const state = get();
    if (state.hydrated && !force) {
      return;
    }

    if (typeof window === "undefined") {
      set({ hydrated: true });
      return;
    }

    const rawSession = localStorage.getItem(AUTH_STORAGE_KEY);
    const legacyRawSession = rawSession ? null : localStorage.getItem(LEGACY_AUTH_STORAGE_KEY);
    const persistedSession = parsePersistedSession(rawSession ?? legacyRawSession);
    const session = normalizePersonalSession(persistedSession);
    if (legacyRawSession || session !== persistedSession) {
      localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    }
    set({ session, hydrated: true, validationChecked: false });
    console.info("[desktop-auth] 已从本地存储恢复个人身份", {
      hasAccessToken: Boolean(session.accessToken),
      account: session.user?.account ?? null,
    });
  },

  persistSession() {
    if (typeof window === "undefined") {
      return;
    }
    const { session } = get();
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    console.info("[desktop-auth] 已写入本地个人身份", {
      account: session.user?.account ?? null,
      hasRefreshToken: Boolean(session.refreshToken),
    });
  },

  /** 更新当前用户头像并立即持久化，供设置页、侧边栏和重启恢复共用同一份头像状态。 */
  updateCurrentUserAvatar(avatarDataUrl) {
    const current = get().session;
    if (!current.user) {
      console.warn("[desktop-auth] 无法更新个人头像：当前没有个人身份");
      return;
    }

    const session: DesktopAuthSession = {
      ...current,
      user: {
        ...current.user,
        avatarDataUrl,
      },
    };
    set({ session });
    get().persistSession();
    console.info("[desktop-auth] 已更新当前用户个人头像", {
      account: session.user?.account ?? null,
      hasAvatar: Boolean(avatarDataUrl),
    });
  },

  applyPersonalSession(payload) {
    const session: DesktopAuthSession = {
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      expiresIn: payload.expiresIn,
      loggedInAt: new Date().toISOString(),
      user: payload.user,
    };
    set({ session, validationChecked: true });
    get().persistSession();
    console.info("[desktop-auth] 已更新个人版本地身份", {
      account: payload.user.account,
    });
  },

  applyRefreshSession(payload) {
    const current = get().session;
    const session: DesktopAuthSession = {
      ...current,
      accessToken: payload.accessToken,
      expiresIn: payload.expiresIn,
      loggedInAt: new Date().toISOString(),
    };
    set({ session, validationChecked: true });
    get().persistSession();
    console.info("[desktop-auth] 已刷新个人版本地 access token", {
      account: session.user?.account ?? null,
    });
  },

  clearSession() {
    set({
      session: createEmptySession(),
      validationChecked: false,
      hydrated: true,
    });
    if (typeof window !== "undefined") {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
    }
    console.info("[desktop-auth] 已清空本地个人身份");
  },

  async createPersonalSession() {
    console.info("[desktop-auth] 开始创建个人版本地身份");
    const response = buildPersonalSession(get().session.user?.avatarDataUrl ?? null);
    get().applyPersonalSession(response);
    console.info("[desktop-auth] 个人版本地身份已就绪", {
      account: response.user.account,
    });
    return response;
  },

  async refreshSession() {
    const { session } = get();
    if (!session.refreshToken) {
      console.info("[desktop-auth] 当前没有本地 refresh token，重建个人身份");
      await get().createPersonalSession();
      return true;
    }

    console.info("[desktop-auth] 刷新个人版本地 access token", {
      account: session.user?.account ?? null,
    });
    const stamp = Date.now().toString(36);
    get().applyRefreshSession({
      accessToken: `${PERSONAL_TOKEN_PREFIX}access-${stamp}`,
      expiresIn: PERSONAL_EXPIRES_IN_SECONDS,
    });
    return true;
  },

  async introspectSession() {
    const { session } = get();
    if (!session.accessToken) {
      console.info("[desktop-auth] 当前没有本地 access token，重建个人身份");
      await get().createPersonalSession();
      return true;
    }

    console.info("[desktop-auth] 个人版本地身份校验通过", {
      account: session.user?.account ?? null,
    });
    set({ validationChecked: true });
    return true;
  },

  applyIntrospectResult(payload) {
    if (!payload.active || !payload.user) {
      console.info("[desktop-auth] 本地身份结果为空，重建个人身份");
      void get().createPersonalSession();
      return true;
    }

    const current = get().session;
    const preservedAvatarDataUrl = current.user?.avatarDataUrl ?? null;
    const nextPayload = buildPersonalSession(payload.user.avatarDataUrl ?? preservedAvatarDataUrl);
    get().applyPersonalSession(nextPayload);
    console.info("[desktop-auth] 已应用个人版本地身份校验结果", { account: payload.user.account });
    return true;
  },

  async ensureAuthenticated() {
    const state = get();
    if (state.restoring) {
      console.info("[desktop-auth] 本地身份恢复进行中，复用当前流程");
      return state.isLoggedIn;
    }

    get().hydrateFromStorage();

    if (!get().isLoggedIn) {
      console.info("[desktop-auth] 当前没有个人身份，自动创建本地个人会话");
      await get().createPersonalSession();
      return true;
    }

    set({ restoring: true });
    try {
      if (get().isAccessTokenExpired) {
        return await get().refreshSession();
      }
      if (!get().validationChecked) {
        return await get().introspectSession();
      }
      return true;
    } finally {
      set({ restoring: false });
    }
  },

};
});
