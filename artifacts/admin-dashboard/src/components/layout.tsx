import { Link, useLocation } from "wouter";
import { LayoutDashboard, Users, Store, Download } from "lucide-react";
import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", () => setInstalled(true));
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === "accepted") setInstalled(true);
    setInstallPrompt(null);
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col md:flex-row" dir="rtl">
      {/* Sidebar */}
      <aside className="w-full md:w-64 border-l border-border bg-card flex flex-col">
        <div className="p-6">
          <h1 className="text-2xl font-bold text-primary flex items-center gap-2">
            <span className="text-white">MRN</span>FLIX
          </h1>
          <p className="text-sm text-muted-foreground mt-1">لوحة تحكم المشتركين</p>
        </div>

        <nav className="flex flex-col gap-2 px-4 flex-1">
          <Link href="/" className={`flex items-center gap-3 px-4 py-3 rounded-md transition-colors ${location === "/" ? "bg-primary/10 text-primary font-medium" : "hover:bg-muted text-muted-foreground"}`}>
            <LayoutDashboard className="h-5 w-5" />
            <span>لوحة القيادة</span>
          </Link>
          <Link href="/subscribers" className={`flex items-center gap-3 px-4 py-3 rounded-md transition-colors ${location.startsWith("/subscribers") ? "bg-primary/10 text-primary font-medium" : "hover:bg-muted text-muted-foreground"}`}>
            <Users className="h-5 w-5" />
            <span>المشتركين</span>
          </Link>
          <Link href="/suppliers" className={`flex items-center gap-3 px-4 py-3 rounded-md transition-colors ${location.startsWith("/suppliers") ? "bg-primary/10 text-primary font-medium" : "hover:bg-muted text-muted-foreground"}`}>
            <Store className="h-5 w-5" />
            <span>الموردون</span>
          </Link>
        </nav>

        {/* Install button */}
        {installPrompt && !installed && (
          <div className="p-4 border-t border-border">
            <button
              onClick={handleInstall}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary/90 transition-colors"
            >
              <Download className="h-4 w-4" />
              تثبيت التطبيق
            </button>
          </div>
        )}
        {installed && (
          <div className="p-4 border-t border-border">
            <p className="text-center text-xs text-green-400">✅ تم التثبيت بنجاح</p>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 md:p-8 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
