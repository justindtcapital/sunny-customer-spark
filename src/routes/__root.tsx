import { Outlet, Link, createRootRoute, HeadContent, Scripts, useRouterState } from "@tanstack/react-router";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { FilterProvider, useFilters } from "@/lib/filter-context";
import { SelectionProvider } from "@/lib/selection-context";
import { DashboardFilterProvider, useDashboardFilters } from "@/lib/dashboard-filter-context";
import { TargetingFilterProvider, useTargetingFilters } from "@/lib/targeting-filter-context";
import { TargetSelectionProvider } from "@/lib/target-selection-context";
import { PortfolioFilterProvider, usePortfolioFilters } from "@/lib/portfolio-filter-context";
import { FilterOptionsProvider } from "@/lib/filter-options-context";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { teamProfile } from "@/lib/user-ownership";
import { LoginScreen } from "@/components/login-screen";
import { ExternalReturn } from "@/components/external/ExternalReturn";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { VicButton } from "@/components/vic/VicPanel";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "VenturePulse — DTC Network Intelligence" },
      { name: "description", content: "DTC network management" },
      { name: "author", content: "Dell Technologies Capital" },
      { name: "twilio-domain-verification", content: "17f0717b1dfc29fa73c9da319bf925fd" },
      { property: "og:title", content: "VenturePulse — DTC Network Intelligence" },
      { property: "og:description", content: "DTC network management" },
      { property: "og:type", content: "website" },
      { name: "twitter:title", content: "VenturePulse — DTC Network Intelligence" },
      { name: "twitter:description", content: "DTC network management" },
      { name: "twitter:card", content: "summary" },
      { name: "theme-color", content: "#ffffff" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: "Venture Pulse" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", type: "image/png", href: "/favicon.png" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,300..800&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="font-sans antialiased">
        {children}
        <Toaster richColors position="top-right" />
        <Scripts />
      </body>
    </html>
  );
}

// One client for the app — the API-health widget (and any future data hooks)
// read through it. Without this provider, useQuery throws "No QueryClient set".
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
  },
});

function RootComponent() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AuthGate />
      </AuthProvider>
    </QueryClientProvider>
  );
}

function AuthGate() {
  const { email, ready } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // External dashboards (/d/<private link>) stand alone: their own sign-in, no app shell or links.
  if (pathname === "/auth" || pathname.startsWith("/d/")) return <Outlet />;

  // Avoid flashing the login screen before the stored session is read.
  if (!ready) return null;
  if (!email) return <><ExternalReturn /><LoginScreen /></>;

  return (
    <FilterOptionsProvider>
    <FilterProvider>
      <DashboardFilterProvider>
        <TargetingFilterProvider>
          <PortfolioFilterProvider>
            <SelectionProvider>
              <TargetSelectionProvider>
                <SidebarProvider>
                  <div className="min-h-screen flex w-full">
                    <SidebarWithFilters />
                    <div className="flex-1 flex flex-col min-w-0">
                      <header className="h-12 flex items-center justify-between border-b border-border bg-background px-4">
                        <SidebarTrigger />
                        <UserMenu />
                      </header>
                      <main className="flex-1 overflow-auto">
                        <Outlet />
                      </main>
                      <VicButton />
                    </div>
                  </div>
                </SidebarProvider>
              </TargetSelectionProvider>
            </SelectionProvider>
          </PortfolioFilterProvider>
        </TargetingFilterProvider>
      </DashboardFilterProvider>
    </FilterProvider>
    </FilterOptionsProvider>
  );
}

function UserMenu() {
  const { email, logout } = useAuth();
  return (
    <div className="flex items-center gap-3">
      <span className="text-sm text-muted-foreground" title={email || undefined}>{teamProfile(email)?.displayName || email}</span>
      <Button variant="ghost" size="sm" onClick={logout}>
        Sign out
      </Button>
    </div>
  );
}

function SidebarWithFilters() {
  const { filters, setFilters } = useFilters();
  const { filters: dashFilters, setFilters: setDashFilters } = useDashboardFilters();
  const { filters: targetFilters, setFilters: setTargetFilters } = useTargetingFilters();
  const { filters: portfolioFilters, setFilters: setPortfolioFilters } = usePortfolioFilters();
  return (
    <AppSidebar
      filters={filters}
      onFiltersChange={setFilters}
      dashboardFilters={dashFilters}
      onDashboardFiltersChange={setDashFilters}
      targetingFilters={targetFilters}
      onTargetingFiltersChange={setTargetFilters}
      portfolioFilters={portfolioFilters}
      onPortfolioFiltersChange={setPortfolioFilters}
    />
  );
}
