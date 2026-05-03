import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { Layout } from "@/components/layout";
import Dashboard from "@/pages/dashboard";
import Subscribers from "@/pages/subscribers";
import EditSubscriber from "@/pages/edit-subscriber";
import Suppliers from "@/pages/suppliers";
import SupplierForm from "@/pages/supplier-form";
import SupplierDetail from "@/pages/supplier-detail";
import NetflixAccountForm from "@/pages/netflix-account-form";

const queryClient = new QueryClient();

function Router() {
  return (
    <Layout>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/subscribers" component={Subscribers} />
        <Route path="/subscribers/:id/edit" component={EditSubscriber} />
        <Route path="/suppliers" component={Suppliers} />
        <Route path="/suppliers/new" component={SupplierForm} />
        <Route path="/suppliers/:id" component={SupplierDetail} />
        <Route path="/suppliers/:id/edit" component={SupplierForm} />
        <Route path="/netflix-accounts/new" component={NetflixAccountForm} />
        <Route path="/netflix-accounts/:id/edit" component={NetflixAccountForm} />
        <Route component={NotFound} />
      </Switch>
    </Layout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
