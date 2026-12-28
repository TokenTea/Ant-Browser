import { Component, type ErrorInfo, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { BrowserRouter as Router, useLocation, useNavigate } from "react-router-dom";
import { Layout } from "./shared/layout";
import { MODAL_EXIT_DURATION_MS, Modal } from "./shared/components/Modal";
import { ToastContainer, toast } from "./shared/components/Toast";
import { Button } from "./shared/components/Button";
import { Loading } from "./shared/components/Loading";
import { TooltipProvider } from "./shared/components/Tooltip";
import { AlertCircle } from "lucide-react";
import { useLayoutStore } from "./store/layoutStore";

interface WailsRuntimeWindow extends Window {
  runtime?: {
    EventsOn?: <T = unknown>(
      eventName: string,
      callback: (data: T) => void,
    ) => (() => void) | void;
  };
}
import { AppRoutes } from "./routes/AppRoutes";
import { lazyNamed } from "./routes/lazyNamed";
import { useNotificationStore } from "./store/notificationStore";
import { useBackupStore } from "./store/backupStore";
import { installWailsOperationLogger } from "./utils/wailsOperationLogger";
import {
  ForceQuit as ForceQuitApp,
  QuitAppOnly as QuitAppOnlyApp,
} from "./wailsjs/go/main/App";
import {
  Quit,
  WindowHide,
} from "./wailsjs/runtime/runtime";

const QuickLaunchModal = lazyNamed(
  () => import("./modules/browser/components/QuickLaunchModal"),
  "QuickLaunchModal",
);
const ExternalUrlRouterModal = lazyNamed(
  () => import("./modules/browser/components/ExternalUrlRouterModal"),
  "ExternalUrlRouterModal",
);

function useWailsNotifications() {
  const addNotification = useNotificationStore((s) => s.addNotification);

  useEffect(() => {
    const runtime = (window as WailsRuntimeWindow).runtime;
    if (!runtime?.EventsOn) return;

    const offCrashed = runtime.EventsOn<{ profileId: string; profileName: string; error: string }>(
      "browser:instance:crashed",
      (data) => {
        const action = data.profileId
          ? {
              type: "navigate" as const,
              label: "查看实例",
              path: `/browser/detail/${encodeURIComponent(data.profileId)}`,
            }
          : undefined;
        addNotification({
          type: "error",
          title: "实例异常退出",
          message: `「${data.profileName || data.profileId}」意外崩溃：${data.error}`,
          source: "runtime",
          dedupeKey: `browser:instance:crashed:${data.profileId}`,
          persistent: true,
          action,
        });
      },
    );

    const offBridgeFailed = runtime.EventsOn<{ profileId: string; profileName: string; error: string }>(
      "proxy:bridge:failed",
      (data) => {
        const action = data.profileId
          ? {
              type: "navigate" as const,
              label: "查看实例",
              path: `/browser/detail/${encodeURIComponent(data.profileId)}`,
            }
          : undefined;
        toast.warning(`「${data.profileName || data.profileId}」代理桥接失败：${data.error}`, 8_000, {
          title: "代理桥接失败",
          source: "runtime",
          dedupeKey: `proxy:bridge:failed:${data.profileId}`,
          persistent: true,
          action,
        });
      },
    );

    const offBridgeDied = runtime.EventsOn<{
      key: string
      error: string
      proxyIds?: string[]
      proxyNames?: string[]
      profileIds?: string[]
      profileNames?: string[]
    }>(
      "proxy:bridge:died",
      (data) => {
        const proxyNames = (data.proxyNames?.filter(Boolean) || data.proxyIds?.filter(Boolean) || []);
        const profileNames = (data.profileNames?.filter(Boolean) || data.profileIds?.filter(Boolean) || []);
        const target = proxyNames.length > 0 ? proxyNames.join("、") : `共 ${data.proxyIds?.length || 1} 个节点`;
        const profileHint = profileNames.length > 0 ? `，影响实例 ${profileNames.join("、")}` : "";
        const errorHint = data.error?.trim() ? `：${data.error.trim()}` : "";
        addNotification({
          type: "warning",
          title: "代理桥接中断",
          message: `代理「${target}」连接中断${profileHint}${errorHint}，相关实例可能无法访问网络`,
          source: "runtime",
          dedupeKey: `proxy:bridge:died:${data.key}`,
          persistent: true,
          action: {
            type: "navigate",
            label: "查看代理池",
            path: "/browser/proxy-pool",
          },
        });
      },
    );

    const offBridgeRecovered = runtime.EventsOn<{ engine?: string; keys?: string[] }>(
      "proxy:bridge:recovered",
      (data) => {
        const keys = data?.keys?.filter(Boolean) || [];
        const store = useNotificationStore.getState();
        if (keys.length > 0) {
          const recoveredSet = new Set(keys);
          for (const item of store.notifications) {
            if (!item.read && item.dedupeKey?.startsWith("proxy:bridge:died:")) {
              const diedKey = item.dedupeKey.slice("proxy:bridge:died:".length);
              if (recoveredSet.has(diedKey)) {
                store.markAsRead(item.id);
              }
            }
          }
        }
        const keyHint = keys.length > 0 ? `（共 ${keys.length} 条链路）` : "";
        toast.success(`代理桥接已自动恢复${keyHint}`, 5_000, {
          title: "代理桥接已恢复",
          source: "runtime",
          dedupeKey: `proxy:bridge:recovered:${keys.join(",") || "all"}`,
          persistent: true,
          action: {
            type: "navigate",
            label: "查看代理池",
            path: "/browser/proxy-pool",
          },
        });
      },
    );

    return () => {
      offCrashed?.();
      offBridgeFailed?.();
      offBridgeDied?.();
      offBridgeRecovered?.();
    };
  }, [addNotification]);
}

function useGlobalErrorNotifications() {
  const addNotification = useNotificationStore((s) => s.addNotification);

  useEffect(() => {
    const toMessage = (value: unknown) => {
      if (value instanceof Error) return value.message || String(value);
      if (typeof value === "string") return value;
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    };

    const handleError = (event: ErrorEvent) => {
      const message = event.message || toMessage(event.error) || "未知脚本错误";
      addNotification({
        type: "error",
        title: "前端异常",
        message,
        source: "frontend",
        dedupeKey: `frontend:error:${message.slice(0, 160)}`,
        persistent: true,
      });
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const message = toMessage(event.reason) || "未知 Promise 异常";
      addNotification({
        type: "error",
        title: "未处理异步异常",
        message,
        source: "frontend",
        dedupeKey: `frontend:rejection:${message.slice(0, 160)}`,
        persistent: true,
      });
    };

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);
    return () => {
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, [addNotification]);
}

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Ant Browser UI ErrorBoundary caught error:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-md rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#DC2626] font-semibold text-[14px]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>页面渲染出现异常</span>
          </div>
          <p className="font-mono-data text-[12px] text-[var(--color-text-secondary)] break-words">
            {this.state.error.message || "未知界面错误"}
          </p>
          <div className="flex items-center gap-2 pt-1">
            <Button
              size="sm"
              onClick={() => {
                this.setState({ error: null });
                window.location.reload();
              }}
            >
              重新加载
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

function CloseConfirmModal() {
  const [open, setOpen] = useState(false);
  const [quittingAction, setQuittingAction] = useState<
    "app-only" | "app-and-browser" | null
  >(null);
  const closeActionTimerRef = useRef<number | null>(null);
  const importInProgress = useBackupStore((s) => s.importInProgress);
  const importProgress = useBackupStore((s) => s.importProgress);
  const importMessage = useBackupStore((s) => s.importMessage);
  const quitting = quittingAction !== null;

  useEffect(() => () => {
    if (closeActionTimerRef.current !== null) {
      window.clearTimeout(closeActionTimerRef.current);
    }
  }, []);

  useEffect(() => {
    const runtime = (window as WailsRuntimeWindow).runtime;
    if (!runtime?.EventsOn) return;

    const off = runtime.EventsOn("app:request-close", () => {
      setQuittingAction(null);
      setOpen(true);
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, []);

  const closeModal = () => {
    if (quitting) return;
    setOpen(false);
  };

  const closeAfterAnimation = (action: () => void | Promise<void>) => {
    if (closeActionTimerRef.current !== null) return;

    setOpen(false);
    closeActionTimerRef.current = window.setTimeout(() => {
      closeActionTimerRef.current = null;
      void action();
    }, MODAL_EXIT_DURATION_MS);
  };

  const handleMinimize = () => {
    if (quitting) return;
    closeAfterAnimation(() => {
      WindowHide();
    });
  };

  const handleQuitAppOnly = () => {
    setQuittingAction("app-only");
    closeAfterAnimation(async () => {
      try {
        await QuitAppOnlyApp();
      } catch (error) {
        console.error("QuitAppOnly failed", error);
        setQuittingAction(null);
      }
    });
  };

  const handleQuitAppAndBrowsers = () => {
    setQuittingAction("app-and-browser");
    closeAfterAnimation(async () => {
      try {
        await Promise.race([
          ForceQuitApp(),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]);
      } catch (error) {
        console.error("ForceQuit failed, falling back to runtime.Quit()", error);
      }
      Quit();
    });
  };

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={importInProgress ? "关闭应用确认" : "关闭应用"}
      size="sm"
      closable={!quitting}
      footer={
        importInProgress ? (
          <>
            <Button variant="secondary" onClick={closeModal} disabled={quitting}>
              继续导入
            </Button>
            <Button
              variant="danger"
              onClick={handleQuitAppAndBrowsers}
              loading={quittingAction === "app-and-browser"}
            >
              仍要关闭
            </Button>
          </>
        ) : undefined
      }
    >
      {importInProgress ? (
        <div className="space-y-3 text-[14px] leading-relaxed text-[var(--color-text-secondary)]">
          <div className="flex items-start gap-2.5 rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-[13px] text-[#92400E]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              当前正在导入备份
              {importProgress > 0 ? `（${importProgress}%）` : ""}
              ，强制关闭会中断本次导入。
            </span>
          </div>
          {importMessage ? (
            <p className="text-[13px] text-[var(--color-text-muted)]">{importMessage}</p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-[14px] leading-relaxed text-[var(--color-text-secondary)]">
            可先最小化到系统托盘保持后台运行，或选择仅退出应用、连同已打开的浏览器一起关闭。
          </p>
          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              className="w-full"
              onClick={handleMinimize}
              disabled={quitting}
            >
              最小化到托盘
            </Button>
            <Button
              className="w-full"
              onClick={handleQuitAppOnly}
              loading={quittingAction === "app-only"}
              disabled={quitting}
            >
              仅退出应用
            </Button>
            <Button
              variant="danger"
              className="w-full"
              onClick={handleQuitAppAndBrowsers}
              loading={quittingAction === "app-and-browser"}
              disabled={quitting}
            >
              退出应用与浏览器
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

function GlobalShortcutsAndModals() {
  const location = useLocation()
  const navigate = useNavigate()
  const activeGlobalModal = useLayoutStore((state) => state.activeGlobalModal)
  const openGlobalModal = useLayoutStore((state) => state.openGlobalModal)
  const closeGlobalModals = useLayoutStore((state) => state.closeGlobalModals)
  const toggleSidebar = useLayoutStore((state) => state.toggleSidebar)
  const requestNavigation = useLayoutStore((state) => state.requestNavigation)
  const quickLaunchOpen = activeGlobalModal === "quick_launch"

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (!(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()

      if (key === "k") {
        event.preventDefault()
        const currentGlobal = useLayoutStore.getState().activeGlobalModal
        if (currentGlobal !== "quick_launch" && (currentGlobal !== null || Boolean(document.querySelector('[role="dialog"]')))) {
          return
        }
        if (currentGlobal === "quick_launch") {
          closeGlobalModals()
        } else {
          openGlobalModal("quick_launch")
        }
        return
      }

      if (isEditableKeyboardTarget(event.target)) {
        return
      }

      if (key === "b") {
        event.preventDefault()
        toggleSidebar()
        return
      }

      if (key === "f") {
        if (useLayoutStore.getState().activeGlobalModal !== null || document.querySelector('[role="dialog"]')) {
          return
        }
        if (
          location.pathname === "/browser/list"
          || location.pathname === "/browser/proxy-pool"
          || location.pathname === "/browser/logs"
        ) {
          event.preventDefault()
          const focusEvent = new CustomEvent("app:focus-search", { cancelable: true })
          const notHandled = window.dispatchEvent(focusEvent)
          if (notHandled) {
            const searchInput = document.querySelector<HTMLInputElement>(
              'main input[placeholder*="搜索"], main input[type="search"]',
            )
            if (searchInput) {
              searchInput.focus()
              searchInput.select()
            }
          }
        }
        return
      }

      if (key === "n") {
        if (useLayoutStore.getState().activeGlobalModal !== null || document.querySelector('[role="dialog"]')) {
          return
        }
        if (location.pathname === "/browser/list") {
          event.preventDefault()
          const createEvent = new CustomEvent("app:quick-create", { cancelable: true })
          const notHandled = window.dispatchEvent(createEvent)
          if (notHandled) {
            requestNavigation(() => navigate("/browser/edit/new"))
          }
        } else if (location.pathname === "/browser/proxy-pool") {
          event.preventDefault()
          window.dispatchEvent(new CustomEvent("app:quick-create", { cancelable: true }))
        }
      }
    }

    const onOpenQuickLaunch = () => {
      const currentGlobal = useLayoutStore.getState().activeGlobalModal
      if (currentGlobal !== "quick_launch" && (currentGlobal !== null || Boolean(document.querySelector('[role="dialog"]')))) {
        return
      }
      openGlobalModal("quick_launch")
    }

    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("app:open-quick-launch", onOpenQuickLaunch)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("app:open-quick-launch", onOpenQuickLaunch)
    }
  }, [closeGlobalModals, location.pathname, navigate, openGlobalModal, requestNavigation, toggleSidebar])

  return (
    <Suspense fallback={null}>
      {quickLaunchOpen ? (
        <QuickLaunchModal
          open={quickLaunchOpen}
          onClose={closeGlobalModals}
        />
      ) : null}
    </Suspense>
  )
}

function App() {
  useEffect(() => {
    installWailsOperationLogger();
  }, []);
  useWailsNotifications();
  useGlobalErrorNotifications();
  const routeFallback = (
    <div className="flex min-h-[240px] items-center justify-center py-10">
      <Loading text="页面加载中..." />
    </div>
  );

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={200} disableHoverableContent>
      <Router>
        <Layout>
          <AppErrorBoundary>
            <Suspense fallback={routeFallback}>
              <AppRoutes />
            </Suspense>
          </AppErrorBoundary>
        </Layout>
        <ToastContainer />
        <CloseConfirmModal />
        <Suspense fallback={null}>
          <ExternalUrlRouterModal />
        </Suspense>
        <GlobalShortcutsAndModals />
      </Router>
    </TooltipProvider>
  );
}

export default App;
