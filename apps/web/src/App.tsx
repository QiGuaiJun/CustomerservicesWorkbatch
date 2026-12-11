import { Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./layouts/AppLayout";
import { RequireAuth } from "./features/auth/AuthContext";
import LoginPage from "./pages/login/LoginPage";
import HomePage from "./pages/home/HomePage";
import AskPage from "./pages/ask/AskPage";
import QaPage from "./pages/qa/QaPage";
import ConsultationsPage from "./pages/consultations/ConsultationsPage";
import ProductsPage from "./pages/products/ProductsPage";
import ProductKnowledgePage from "./pages/knowledge/ProductKnowledgePage";
import MedicalKnowledgePage from "./pages/knowledge/MedicalKnowledgePage";
import AnalyticsPage from "./pages/analytics/AnalyticsPage";
import QualityPage from "./pages/quality/QualityPage";
import DataCenterPage from "./pages/data/DataCenterPage";
import SettingsPage from "./pages/settings/SettingsPage";
import TeamPage from "./pages/team/TeamPage";
import PlaceholderPage from "./pages/placeholder/PlaceholderPage";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Navigate to="/home" replace />} />
        <Route path="/home" element={<HomePage />} />
        <Route path="/ask" element={<AskPage />} />
        <Route path="/qa" element={<QaPage />} />
        <Route path="/consultations" element={<ConsultationsPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/knowledge/product" element={<ProductKnowledgePage />} />
        <Route path="/knowledge/medical" element={<MedicalKnowledgePage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/quality" element={<QualityPage />} />
        <Route path="/data" element={<DataCenterPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="*" element={<PlaceholderPage title="页面不存在" milestone="—" desc="请从左侧导航选择模块。" />} />
      </Route>
    </Routes>
  );
}
