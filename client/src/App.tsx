import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './layout/AppLayout.tsx';
import { ComponentsPreviewPage } from './pages/ComponentsPreviewPage.tsx';
import { CustomerPage } from './pages/customers/CustomerPage.tsx';
import { CustomersPage } from './pages/customers/CustomersPage.tsx';
import { InvoicesPage } from './pages/invoices/InvoicesPage.tsx';
import { ActPage } from './pages/acts/ActPage.tsx';
import { InvoiceEditorPage } from './pages/invoices/InvoiceEditorPage.tsx';
import { QuotesPage } from './pages/quotes/QuotesPage.tsx';
import { ProductsPage } from './pages/products/ProductsPage.tsx';
import { ReportsPage } from './pages/reports/ReportsPage.tsx';
import { RsPage } from './pages/rs/RsPage.tsx';
import { SettingsPage } from './pages/settings/SettingsPage.tsx';

export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/invoices" replace />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="invoices/new" element={<InvoiceEditorPage />} />
        <Route path="invoices/:id/edit" element={<InvoiceEditorPage />} />
        <Route path="quotes" element={<QuotesPage />} />
        <Route path="quotes/new" element={<InvoiceEditorPage kind="quote" />} />
        <Route path="quotes/:id/edit" element={<InvoiceEditorPage kind="quote" />} />
        <Route path="acts/:id" element={<ActPage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="customers/:id" element={<CustomerPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="rs" element={<RsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        {/* Developer-only preview of the shared components. Not in the menu, not in production. */}
        {import.meta.env.DEV && <Route path="dev/components" element={<ComponentsPreviewPage />} />}
        <Route path="*" element={<Navigate to="/invoices" replace />} />
      </Route>
    </Routes>
  );
}
