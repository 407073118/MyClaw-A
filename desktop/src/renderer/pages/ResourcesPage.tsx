import { useEffect } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArchiveX,
  Blocks,
  BookOpenText,
  Compass,
  FileText,
  FolderKanban,
  Mic,
  Plug,
  SlidersHorizontal,
  Workflow,
} from "lucide-react";

type ResourceEntry = {
  id: "learning" | "memory" | "files" | "meetings";
  title: string;
  eyebrow: string;
  description: string;
  to: string;
  cta: string;
  icon: typeof BookOpenText;
};

const resourceEntries: ResourceEntry[] = [
  {
    id: "learning",
    title: "学习收件箱",
    eyebrow: "候选审批",
    description: "审核助手建议沉淀的用户记忆、助手教训、项目事实和流程候选。",
    to: "/learning-inbox",
    cta: "处理候选",
    icon: ArchiveX,
  },
  {
    id: "memory",
    title: "记忆",
    eyebrow: "长期上下文",
    description: "整理个人偏好、项目背景和可被对话引用的 Markdown 资料。",
    to: "/memory",
    cta: "打开记忆",
    icon: BookOpenText,
  },
  {
    id: "files",
    title: "文件",
    eyebrow: "最近产出",
    description: "回看助手生成的文档、草稿、交付物和本地落盘目录。",
    to: "/files",
    cta: "查看文件",
    icon: FileText,
  },
  {
    id: "meetings",
    title: "会议",
    eyebrow: "语音记录",
    description: "管理会议录音、转写稿、纪要和后续行动。",
    to: "/meetings",
    cta: "进入会议",
    icon: Mic,
  },
];

const extensionLinks = [
  { id: "tools", to: "/tools", title: "工具权限", description: "检查本地工具开关和运行权限。", icon: SlidersHorizontal },
  { id: "mcp", to: "/mcp", title: "连接器", description: "接入 MCP 服务和外部数据源。", icon: Plug },
  { id: "skills", to: "/skills", title: "技能", description: "管理本地 Skills 包和说明文件。", icon: Blocks },
  { id: "workflows", to: "/workflows", title: "自动化", description: "维护可复用的工作流能力。", icon: Workflow },
  { id: "hub", to: "/hub", title: "发现", description: "浏览可导入的云端资源。", icon: Compass },
  { id: "projects", to: "/projects", title: "项目能力", description: "绑定项目上下文和专属能力。", icon: FolderKanban },
];

/** 渲染个人资源库聚合页，把原先分散的内容与扩展入口收束到一个页面。 */
export default function ResourcesPage() {
  useEffect(() => {
    console.info("[resources-page] 打开个人资源库聚合入口");
  }, []);

  return (
    <main data-testid="resources-page" className="page-shell resources-page">
      <header className="page-header page-header--sticky">
        <div className="page-header__lead">
          <div className="page-header__eyebrow">
            <BookOpenText size={14} />
            <span>Resources</span>
          </div>
          <h2 className="page-header__title">资源库</h2>
          <p className="page-header__subtitle">
            把个人记忆、工作文件、会议记录和扩展能力放在一起，侧边栏只保留日常真正要进的地方。
          </p>
        </div>
      </header>

      <section className="page-content resources-content" aria-label="资源库入口">
        <div className="resources-layout">
          <section className="resources-core-panel" aria-labelledby="resources-core-title">
            <div className="resources-section-heading">
              <h3 id="resources-core-title">个人资源</h3>
              <p>日常会反复打开的资料入口，保持在主列表中。</p>
            </div>
            <div className="resources-primary-list">
              {resourceEntries.map((entry) => {
                const Icon = entry.icon;
                return (
                  <Link
                    key={entry.id}
                    data-testid={`resource-link-${entry.id}`}
                    className="resource-row"
                    to={entry.to}
                  >
                    <span className="resource-row__icon" aria-hidden="true">
                      <Icon size={20} />
                    </span>
                    <span className="resource-row__body">
                      <span className="resource-row__eyebrow">{entry.eyebrow}</span>
                      <strong>{entry.title}</strong>
                      <span>{entry.description}</span>
                    </span>
                    <span className="resource-row__action">
                      {entry.cta}
                      <ArrowRight size={15} />
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>

          <aside
            className="resources-extension-panel"
            data-testid="resources-extension-panel"
            aria-labelledby="resources-extension-title"
          >
            <div className="resources-section-heading">
              <h3 id="resources-extension-title">扩展能力</h3>
              <p>低频但关键的配置、发现和能力管理入口集中放在这里。</p>
            </div>
            <div className="resources-extension-list">
              {extensionLinks.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    data-testid={`resource-extension-${item.id}`}
                    className="resource-extension-link"
                    to={item.to}
                  >
                    <span className="resource-extension-link__icon" aria-hidden="true">
                      <Icon size={15} />
                    </span>
                    <span className="resource-extension-link__body">
                      <strong>{item.title}</strong>
                      <span>{item.description}</span>
                    </span>
                    <ArrowRight size={14} className="resource-extension-link__arrow" aria-hidden="true" />
                  </Link>
                );
              })}
            </div>
          </aside>
        </div>
      </section>

      <style>{`
        .resources-page {
          min-width: 0;
        }

        .resources-content {
          display: block;
        }

        .resources-layout {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(320px, 380px);
          align-items: start;
          gap: 20px;
        }

        .resources-core-panel,
        .resources-extension-panel {
          min-width: 0;
          display: grid;
          gap: 14px;
        }

        .resources-primary-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .resource-row {
          display: grid;
          grid-template-columns: 40px minmax(0, 1fr) auto;
          align-items: center;
          gap: 14px;
          min-height: 82px;
          padding: 14px 16px;
          color: inherit;
          text-decoration: none;
          border: 1px solid var(--row-border);
          border-radius: var(--radius-lg);
          background: var(--bg-surface);
          transition: background 0.15s ease, border-color 0.15s ease;
        }

        .resource-row:hover {
          background: var(--bg-surface-hover);
          border-color: var(--row-border-hover);
        }

        .resource-row__icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border-radius: 8px;
          background: rgba(16, 163, 127, 0.12);
          color: var(--accent-cyan);
        }

        .resource-row__body {
          display: grid;
          gap: 5px;
          min-width: 0;
        }

        .resource-row__body strong {
          color: var(--text-primary);
          font-size: 0.94rem;
        }

        .resource-row__body span:last-child {
          color: var(--text-secondary);
          font-size: 0.82rem;
          line-height: 1.5;
        }

        .resource-row__eyebrow {
          color: var(--text-muted);
          font-size: 0.72rem;
          font-weight: 700;
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }

        .resource-row__action {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: var(--text-secondary);
          font-size: 0.84rem;
          font-weight: 700;
          white-space: nowrap;
        }

        .resources-section-heading {
          display: grid;
          gap: 6px;
        }

        .resources-section-heading h3 {
          margin: 0;
          color: var(--text-primary);
          font-size: 1rem;
        }

        .resources-section-heading p {
          margin: 0;
          color: var(--text-secondary);
          font-size: 0.9rem;
        }

        .resources-extension-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .resource-extension-link {
          display: grid;
          grid-template-columns: 32px minmax(0, 1fr) 14px;
          align-items: center;
          gap: 10px;
          min-height: 58px;
          padding: 10px 12px;
          color: var(--text-secondary);
          text-decoration: none;
          border: 1px solid var(--row-border);
          border-radius: var(--radius-md);
          background: rgba(255, 255, 255, 0.03);
          transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
        }

        .resource-extension-link:hover {
          color: var(--text-primary);
          background: var(--bg-surface-hover);
          border-color: var(--row-border-hover);
        }

        .resource-extension-link__icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          border-radius: var(--radius-md);
          background: rgba(255, 255, 255, 0.05);
          color: var(--accent-cyan);
        }

        .resource-extension-link__body {
          min-width: 0;
          display: grid;
          gap: 3px;
        }

        .resource-extension-link__body strong {
          color: var(--text-primary);
          font-size: 0.84rem;
        }

        .resource-extension-link__body span {
          overflow: hidden;
          color: var(--text-muted);
          font-size: 0.74rem;
          line-height: 1.35;
          white-space: nowrap;
          text-overflow: ellipsis;
        }

        .resource-extension-link__arrow {
          color: var(--text-muted);
        }

        @media (max-width: 980px) {
          .resources-layout {
            grid-template-columns: minmax(0, 1fr);
          }
        }

        @media (max-width: 760px) {
          .resource-row {
            grid-template-columns: 40px minmax(0, 1fr);
          }

          .resource-row__action {
            grid-column: 2;
          }
        }
      `}</style>
    </main>
  );
}
