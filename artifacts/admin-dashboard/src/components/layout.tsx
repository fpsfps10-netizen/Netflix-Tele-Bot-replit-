import { Link, useLocation } from "wouter";
import { LayoutDashboard, Users, Store } from "lucide-react";

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col md:flex-row" dir="rtl">
      {/* Sidebar */}
      <aside className="w-full md:w-64 border-l border-border bg-card">
        <div className="p-6">
          <h1 className="text-2xl font-bold text-primary flex items-center gap-2">
            <span className="text-white">MRN</span>FLIX
          </h1>
          <p className="text-sm text-muted-foreground mt-1">لوحة تحكم المشتركين</p>
        </div>
        <nav className="flex flex-col gap-2 px-4">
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
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 md:p-8 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
