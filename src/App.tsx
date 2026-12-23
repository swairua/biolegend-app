import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Routes, Route } from "react-router-dom";
import { enableResizeObserverErrorSuppression } from "@/utils/resizeObserverErrorHandler";
import { useEffect } from "react";
import { CAPABILITIES } from "@/utils/permissions";
import { Layout } from "@/components/layout/Layout";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { EnhancedLogin } from "@/components/auth/EnhancedLogin";
import Index from "./pages/Index";
import Quotations from "./pages/Quotations";
import Invoices from "./pages/Invoices";
import Receipts from "./pages/Receipts";
import Payments from "./pages/Payments";
import Inventory from "./pages/Inventory";
import Customers from "./pages/Customers";
import DeliveryNotes from "./pages/DeliveryNotes";
import Proforma from "./pages/Proforma";
import SalesReports from "./pages/reports/SalesReports";
import InventoryReports from "./pages/reports/InventoryReports";
import StatementOfAccounts from "./pages/reports/StatementOfAccounts";
import CompanySettings from "./pages/settings/CompanySettings";
import UserManagement from "./pages/settings/UserManagement";
import LoyaltySettings from "./pages/settings/LoyaltySettings";
import RoleManagement from "./pages/roles/RoleManagement";
import RemittanceAdvice from "./pages/RemittanceAdvice";
import LPOs from "./pages/LPOs";
import CreditNotes from "./pages/CreditNotes";
import Expenses from "./pages/Expenses";
import AccountingPeriods from "./pages/settings/AccountingPeriods";
import ProfitAndLoss from "./pages/reports/ProfitAndLoss";
import NotFound from "./pages/NotFound";
import PaymentSynchronizationPage from "./pages/PaymentSynchronization";
import OptimizedInventory from "./pages/OptimizedInventory";
import PerformanceOptimizerPage from "./pages/PerformanceOptimizerPage";
import OptimizedCustomers from "./pages/OptimizedCustomers";
import CustomerPerformanceOptimizerPage from "./pages/CustomerPerformanceOptimizerPage";
import SetupAndTest from "./components/SetupAndTest";
import AuthTest from "./components/AuthTest";
import RLSDebug from "./pages/RLSDebug";
import LegacyUsdMigrationPage from "./pages/LegacyUsdMigrationPage";

const App = () => {

  useEffect(() => {
    // Suppress ResizeObserver loop errors
    enableResizeObserverErrorSuppression();

  }, []);

  return (
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <Layout>
        <Routes>
          {/* Public Login Route */}
          <Route path="/login" element={<EnhancedLogin />} />

          {/* Dashboard */}
          <Route
            path="/"
            element={
              <ProtectedRoute requiredCapability="dashboard">
                <Index />
              </ProtectedRoute>
            }
          />

          {/* Sales & Customer Management */}
          <Route 
            path="/quotations" 
            element={
              <ProtectedRoute requiredCapability="quotations">
                <Quotations />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/quotations/new" 
            element={
              <ProtectedRoute requiredCapability="quotations">
                <Quotations />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/customers" 
            element={
              <ProtectedRoute requiredCapability="customers">
                <Customers />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/customers/new" 
            element={
              <ProtectedRoute requiredCapability="customers">
                <Customers />
              </ProtectedRoute>
            } 
          />

          {/* Financial Management */}
          <Route 
            path="/invoices" 
            element={
              <ProtectedRoute requiredCapability="invoices">
                <Invoices />
              </ProtectedRoute>
            } 
          />
          <Route
            path="/invoices/new"
            element={
              <ProtectedRoute requiredCapability="invoices">
                <Invoices />
              </ProtectedRoute>
            }
          />
          <Route
            path="/receipts"
            element={
              <ProtectedRoute requiredCapability="payments">
                <Receipts />
              </ProtectedRoute>
            }
          />
          <Route
            path="/receipts/new"
            element={
              <ProtectedRoute requiredCapability="payments">
                <Receipts />
              </ProtectedRoute>
            }
          />
          <Route
            path="/payments"
            element={
              <ProtectedRoute requiredCapability="payments">
                <Payments />
              </ProtectedRoute>
            }
          />
          <Route 
            path="/payments/new" 
            element={
              <ProtectedRoute requiredCapability="payments">
                <Payments />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/credit-notes" 
            element={
              <ProtectedRoute requiredCapability="creditNotes">
                <CreditNotes />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/credit-notes/new" 
            element={
              <ProtectedRoute requiredCapability="creditNotes">
                <CreditNotes />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/proforma" 
            element={
              <ProtectedRoute requiredCapability="proforma">
                <Proforma />
              </ProtectedRoute>
            } 
          />

          {/* Procurement & Inventory */}
          <Route 
            path="/lpos" 
            element={
              <ProtectedRoute requiredCapability="lpos">
                <LPOs />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/lpos/new" 
            element={
              <ProtectedRoute requiredCapability="lpos">
                <LPOs />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/inventory" 
            element={
              <ProtectedRoute requiredCapability="inventory">
                <Inventory />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/inventory/new" 
            element={
              <ProtectedRoute requiredCapability="inventory">
                <Inventory />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/delivery-notes" 
            element={
              <ProtectedRoute requiredCapability="deliveryNotes">
                <DeliveryNotes />
              </ProtectedRoute>
            } 
          />

          {/* Additional Features */}
          <Route 
            path="/remittance" 
            element={
              <ProtectedRoute requiredCapability="payments">
                <RemittanceAdvice />
              </ProtectedRoute>
            } 
          />
          <Route
            path="/expenses"
            element={
              <ProtectedRoute requiredCapability="expensesRead">
                <Expenses />
              </ProtectedRoute>
            }
          />

          {/* Reports */}
          <Route 
            path="/reports/sales" 
            element={
              <ProtectedRoute requiredCapability="reports">
                <SalesReports />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/reports/inventory" 
            element={
              <ProtectedRoute requiredCapability="reports">
                <InventoryReports />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/reports/statements" 
            element={
              <ProtectedRoute requiredCapability="reports">
                <StatementOfAccounts />
              </ProtectedRoute>
            } 
          />
          <Route
            path="/reports/profit-loss"
            element={
              <ProtectedRoute requiredCapability="reports">
                <ProfitAndLoss />
              </ProtectedRoute>
            }
          />

          {/* Settings */}
          <Route
            path="/settings/company"
            element={
              <ProtectedRoute allowedRoles={CAPABILITIES.settingsCompany}>
                <CompanySettings />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/users"
            element={
              <ProtectedRoute allowedRoles={CAPABILITIES.userManagement}>
                <UserManagement />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/loyalty"
            element={
              <ProtectedRoute allowedRoles={CAPABILITIES.loyaltySettings}>
                <LoyaltySettings />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/accounting-periods"
            element={
              <ProtectedRoute requiredCapability="accountingPeriods">
                <AccountingPeriods />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings/roles"
            element={
              <ProtectedRoute allowedRoles={CAPABILITIES.roleManagement}>
                <RoleManagement />
              </ProtectedRoute>
            }
          />

          <Route
            path="/setup-test"
            element={
              <ProtectedRoute>
                <SetupAndTest />
              </ProtectedRoute>
            }
          />

          {/* Authentication Test - No protection needed */}
          <Route path="/auth-test" element={<AuthTest />} />


          {/* Payment Synchronization - No protection needed for setup */}
          <Route path="/payment-sync" element={<PaymentSynchronizationPage />} />


          {/* Optimized Inventory - Performance-optimized inventory page */}
          <Route
            path="/optimized-inventory"
            element={
              <ProtectedRoute requiredCapability="inventory">
                <OptimizedInventory />
              </ProtectedRoute>
            }
          />

          {/* Performance Optimizer - Database and inventory performance optimization */}
          <Route path="/performance-optimizer" element={<PerformanceOptimizerPage />} />


          {/* Optimized Customers - Performance-optimized customers page */}
          <Route
            path="/optimized-customers"
            element={
              <ProtectedRoute requiredCapability="customers">
                <OptimizedCustomers />
              </ProtectedRoute>
            }
          />

          {/* Customer Performance Optimizer - Database and customer performance optimization */}
          <Route path="/customer-performance-optimizer" element={<CustomerPerformanceOptimizerPage />} />

          {/* RLS Debug Tool - Diagnose and fix Row Level Security issues */}
          <Route path="/rls-debug" element={<RLSDebug />} />

          {/* Legacy USD Migration - Backfill currency metadata for legacy USD records */}
          <Route
            path="/migrate/legacy-usd"
            element={
              <ProtectedRoute>
                <LegacyUsdMigrationPage />
              </ProtectedRoute>
            }
          />

          {/* 404 Page */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Layout>
    </TooltipProvider>
  );
};

export default App;
