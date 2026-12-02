import { Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./layouts/AppLayout";
import { RequireAuth } from "./features/auth/AuthContext";
import LoginPage from "./pages/login/LoginPage";
import HomePage from "./pages/home/HomePage";
import AskPage from "./pages/ask/AskPage";
import QaPage from "./pages/qa/QaPage";
import DataCenterPage from "./pages/data/DataCenterPage";
import SettingsPage from "./pages/settings/SettingsPage";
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
        <Route
          path="/consultations"
          element={<PlaceholderPage title="咨询记录" milestone="M1" desc="每次咨询独立成记录，支持筛选、状态流转与敏感信息脱敏。" />}
        />
        <Route
          path="/products"
          element={<PlaceholderPage title="商品推荐" milestone="M3" desc="商品搜索、推荐清单、话术与链接复制、发送状态与结果回填。" />}
        />
        <Route
          path="/knowledge/product"
          element={<PlaceholderPage title="产品知识库" milestone="M4" desc="结构化产品资料，保留原始说明书，与 QA、商品双向关联。" />}
        />
        <Route
          path="/knowledge/medical"
          element={<PlaceholderPage title="医药知识库" milestone="M4" desc="医学文献与说明书上传、章节切分、审核后建索引，检索结果标注证据等级。" />}
        />
        <Route
          path="/analytics"
          element={<PlaceholderPage title="客服数据分析" milestone="M5" desc="咨询量、解决率、QA 采用率、知识库效果，指标可下钻到明细核对。" />}
        />
        <Route
          path="/quality"
          element={<PlaceholderPage title="AI 质检" milestone="M5" desc="六维度质检，AI 仅提示风险，高风险由管理人员人工复核。" />}
        />
        <Route path="/data" element={<DataCenterPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<PlaceholderPage title="页面不存在" milestone="—" desc="请从左侧导航选择模块。" />} />
      </Route>
    </Routes>
  );
}
