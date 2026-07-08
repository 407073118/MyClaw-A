import { useEffect } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";

import AppShell from "../layouts/AppShell";
import { useWorkspaceStore } from "../stores/workspace";

// Electron 桌面端直接静态导入页面，避免本地文件场景下的额外懒加载闪烁。
import SetupPage from "../pages/SetupPage";
import ChatPage from "../pages/ChatPage";
import TodayPage from "../pages/TodayPage";
import HubPage from "../pages/HubPage";
import ProjectsPage from "../pages/ProjectsPage";
import ToolsPage from "../pages/ToolsPage";
import ResourcesPage from "../pages/ResourcesPage";
import McpPage from "../pages/McpPage";
import McpDetailPage from "../pages/McpDetailPage";
import LearningInboxPage from "../pages/LearningInboxPage";
import MemoryWorkspacePage from "../pages/MemoryWorkspacePage";
import FilesWorkspacePage from "../pages/FilesWorkspacePage";
import SkillsPage from "../pages/SkillsPage";
import SkillDetailPage from "../pages/SkillDetailPage";
import SiliconPersonEntryPage from "../pages/SiliconPersonEntryPage";
import SiliconPersonCreatePage from "../pages/SiliconPersonCreatePage";
import SiliconPersonWorkspacePage from "../pages/SiliconPersonWorkspacePage";
import WorkflowsPage from "../pages/WorkflowsPage";
import WorkflowStudioPage from "../pages/WorkflowStudioPage";
import MeetingsPage from "../pages/MeetingsPage";
import TimeCenterPage from "../pages/TimeCenterPage";
import TimeJobDetailPage from "../pages/TimeJobDetailPage";
import PublishDraftPage from "../pages/PublishDraftPage";
import SettingsPage from "../pages/SettingsPage";
import ModelsPage from "../pages/ModelsPage";
import ModelDetailPage from "../pages/ModelDetailPage";
import PersonalPromptPage from "../pages/PersonalPromptPage";

/** 兼容旧助手聊天链接：选中聊天对象后回到共享主聊天容器。 */
function SiliconPersonChatRedirectPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const setActiveSiliconPersonId = useWorkspaceStore((state) => state.setActiveSiliconPersonId);

  useEffect(() => {
    if (!id) {
      void navigate("/employees", { replace: true });
      return;
    }
    console.info("[router] 兼容旧助手聊天路由，切换共享聊天对象", {
      siliconPersonId: id,
    });
    setActiveSiliconPersonId(id);
    void navigate("/chat", { replace: true });
  }, [id, navigate, setActiveSiliconPersonId]);

  return null;
}

/** 注册渲染层全部路由。 */
export function AppRoutes() {
  return (
    <Routes>
      {/* 首次启动且尚未配置模型时的初始化页 */}
      <Route path="/setup" element={<SetupPage />} />

      {/* 个人版不提供登录页，旧链接统一回到主聊天入口。 */}
      <Route path="/login" element={<Navigate to="/chat" replace />} />

      {/* 主应用路由统一包裹在 AppShell 中，启动时自动创建本地个人身份。 */}
      <Route element={<AppShell />}>
        {/* 默认入口为日程规划，让用户打开桌面就先看见自己、硅基人和自动任务的时间轴。 */}
        <Route index element={<Navigate to="/chat" replace />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/today" element={<TodayPage />} />
        <Route path="/hub" element={<HubPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/tools" element={<ToolsPage />} />
        <Route path="/resources" element={<ResourcesPage />} />
        <Route path="/learning-inbox" element={<LearningInboxPage />} />
        <Route path="/memory" element={<MemoryWorkspacePage />} />
        <Route path="/files" element={<FilesWorkspacePage />} />
        <Route path="/mcp" element={<McpPage />} />
        <Route path="/mcp/new" element={<McpDetailPage />} />
        <Route path="/mcp/:id" element={<McpDetailPage />} />
        <Route path="/skills" element={<SkillsPage />} />
        <Route path="/skills/:id" element={<SkillDetailPage />} />
        <Route path="/employees" element={<SiliconPersonEntryPage />} />
        <Route path="/employees/new" element={<SiliconPersonCreatePage />} />
        <Route path="/employees/:id" element={<SiliconPersonChatRedirectPage />} />
        <Route path="/employees/:id/studio" element={<SiliconPersonWorkspacePage />} />
        <Route path="/workflows" element={<WorkflowsPage />} />
        <Route path="/workflows/:id" element={<WorkflowStudioPage />} />
        <Route path="/meetings" element={<MeetingsPage />} />
        <Route path="/meetings/:id" element={<MeetingsPage />} />
        <Route path="/time" element={<TimeCenterPage />} />
        <Route path="/time/jobs/:id" element={<TimeJobDetailPage />} />
        <Route path="/publish-drafts" element={<PublishDraftPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/me/prompt" element={<PersonalPromptPage />} />
        <Route path="/settings/models" element={<ModelsPage />} />
        <Route path="/settings/models/new" element={<ModelDetailPage />} />
        <Route path="/settings/models/:id" element={<ModelDetailPage />} />
      </Route>

      {/* 兜底跳转 */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
