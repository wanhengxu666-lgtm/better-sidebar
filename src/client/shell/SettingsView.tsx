import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react';
import type { BetterSidebarSettings, OpenWithApp } from '../../shared/types.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './shell.module.css';

const CARD_LABELS: Record<string, string> = {
  files: '文件工作台与预览',
  git: 'Git 变更与提交图谱',
  search: '全局文本与文件搜索',
  recent: '最近打开的文件',
  settings: '侧边栏设置与定制',
};

export function SettingsView() {
  const settings = useWorkbenchStore((s) => s.settings);
  const updateSettings = useWorkbenchStore((s) => s.updateSettings);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [draft, setDraft] = useState<BetterSidebarSettings | null>(settings);
  const [excludeText, setExcludeText] = useState('');
  const [extraDirsText, setExtraDirsText] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [newAppLabel, setNewAppLabel] = useState('');
  const [newAppCmd, setNewAppCmd] = useState('');
  const [newAppArgs, setNewAppArgs] = useState('{path}');

  useEffect(() => {
    if (!settings) return;
    setDraft(settings);
    setExcludeText(settings.excludeGlobs.join('\n'));
    setExtraDirsText(settings.allowedExtraDirs.join('\n'));
  }, [settings]);

  if (!draft) {
    return <div style={{ padding: 20, color: 'var(--bsb-fg-muted)' }}>正在加载设置…</div>;
  }

  const saveAll = async () => {
    const excludeGlobs = excludeText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const allowedExtraDirs = extraDirsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    await updateSettings({
      fileTreeMode: draft.fileTreeMode,
      showHiddenAndIgnored: draft.showHiddenAndIgnored,
      excludeGlobs,
      largeFileThresholdBytes: draft.largeFileThresholdBytes,
      allowOutsideWorkspace: draft.allowOutsideWorkspace,
      allowedExtraDirs,
      htmlSandbox: draft.htmlSandbox,
      markdown: draft.markdown,
      openWithApps: draft.openWithApps,
      enabledTabs: draft.enabledTabs,
      startPageCards: draft.startPageCards,
      commitAi: {
        enabled: draft.commitAi.enabled,
        baseUrl: draft.commitAi.baseUrl,
        model: draft.commitAi.model,
        ...(newApiKey !== '' ? { apiKey: newApiKey } : {}),
      },
    });
    setNewApiKey('');
    pushToast('设置已保存并生效', 'success');
  };

  const moveCard = (index: number, delta: number) => {
    const next = [...draft.startPageCards];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setDraft({ ...draft, startPageCards: next });
  };

  const addCustomApp = () => {
    if (!newAppLabel.trim() || !newAppCmd.trim()) return;
    const item: OpenWithApp = {
      id: `custom-${Date.now()}`,
      label: newAppLabel.trim(),
      command: newAppCmd.trim(),
      argsTemplate: newAppArgs.trim() ? newAppArgs.trim().split(/\s+/) : ['{path}'],
    };
    setDraft({ ...draft, openWithApps: [...draft.openWithApps, item] });
    setNewAppLabel('');
    setNewAppCmd('');
    setNewAppArgs('{path}');
  };

  return (
    <div className={styles.settingsPage}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>侧边栏设置</h2>
        <button className="bsb-btn bsb-btn-primary" onClick={() => void saveAll()}>
          <Save size={13} />
          保存全部设置
        </button>
      </div>

      {/* Layout & Tree */}
      <section className={styles.settingsSection}>
        <h3 className={styles.settingsSectionTitle}>工作台布局与文件树</h3>
        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>文件树显示模式</span>
            <span className={styles.settingHint}>合并模式在工作台左侧停靠抽屉；分栏模式作为独立标签页打开</span>
          </div>
          <select
            className={styles.textInput}
            value={draft.fileTreeMode}
            onChange={(e) =>
              setDraft({ ...draft, fileTreeMode: e.target.value as 'merged' | 'split' })
            }
          >
            <option value="merged">合并模式（默认）</option>
            <option value="split">分栏模式（独立页签）</option>
          </select>
        </div>

        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>默认显示隐藏文件与忽略目录</span>
            <span className={styles.settingHint}>文件树工具栏也随时提供一键眼睛开关</span>
          </div>
          <input
            type="checkbox"
            checked={draft.showHiddenAndIgnored}
            onChange={(e) => setDraft({ ...draft, showHiddenAndIgnored: e.target.checked })}
          />
        </div>

        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>排除目录 / Glob 规则（每行一条）</span>
            <span className={styles.settingHint}>同时作用于文件树默认过滤与全局搜索</span>
          </div>
        </div>
        <textarea
          className={styles.textareaInput}
          value={excludeText}
          onChange={(e) => setExcludeText(e.target.value)}
        />
      </section>

      {/* Markdown & HTML Sandbox & Large File */}
      <section className={styles.settingsSection}>
        <h3 className={styles.settingsSectionTitle}>编辑器、Markdown 与预览沙箱</h3>
        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>Markdown 默认打开模式</span>
          </div>
          <select
            className={styles.textInput}
            value={draft.markdown.defaultMode}
            onChange={(e) =>
              setDraft({
                ...draft,
                markdown: {
                  ...draft.markdown,
                  defaultMode: e.target.value as 'source' | 'preview' | 'split',
                },
              })
            }
          >
            <option value="split">实时分屏（源码 + 预览）</option>
            <option value="preview">富文本预览（含大纲/Mermaid）</option>
            <option value="source">纯 CodeMirror 源码</option>
          </select>
        </div>

        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>Markdown 编辑 / 预览字号（px）</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ fontSize: 12 }}>
              编辑{' '}
              <input
                type="number"
                min={10}
                max={32}
                className={styles.textInput}
                style={{ width: 62 }}
                value={draft.markdown.editorFontSize}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    markdown: { ...draft.markdown, editorFontSize: Number(e.target.value) || 13 },
                  })
                }
              />
            </label>
            <label style={{ fontSize: 12 }}>
              预览{' '}
              <input
                type="number"
                min={10}
                max={32}
                className={styles.textInput}
                style={{ width: 62 }}
                value={draft.markdown.previewFontSize}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    markdown: { ...draft.markdown, previewFontSize: Number(e.target.value) || 14 },
                  })
                }
              />
            </label>
          </div>
        </div>

        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>大文件分页预览阈值（KiB）</span>
            <span className={styles.settingHint}>超过此大小的文本文件自动走只读分页预览，默认 1024 KiB（1 MiB）</span>
          </div>
          <input
            type="number"
            min={64}
            max={10240}
            className={styles.textInput}
            style={{ width: 100 }}
            value={Math.round(draft.largeFileThresholdBytes / 1024)}
            onChange={(e) =>
              setDraft({
                ...draft,
                largeFileThresholdBytes: Math.max(64, Number(e.target.value) || 1024) * 1024,
              })
            }
          />
        </div>

        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>HTML 沙箱预览权限</span>
            <span className={styles.settingHint}>始终保持不透明源隔离（无 allow-same-origin），防泄露 Sidecar Token</span>
          </div>
          <div style={{ display: 'flex', gap: 12, fontSize: 12 }}>
            <label>
              <input
                type="checkbox"
                checked={draft.htmlSandbox.allowScripts}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    htmlSandbox: { ...draft.htmlSandbox, allowScripts: e.target.checked },
                  })
                }
              />{' '}
              允许脚本
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.htmlSandbox.allowForms}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    htmlSandbox: { ...draft.htmlSandbox, allowForms: e.target.checked },
                  })
                }
              />{' '}
              允许表单
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.htmlSandbox.allowPopups}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    htmlSandbox: { ...draft.htmlSandbox, allowPopups: e.target.checked },
                  })
                }
              />{' '}
              允许弹窗
            </label>
          </div>
        </div>
      </section>

      {/* Workspace Security */}
      <section className={styles.settingsSection}>
        <h3 className={styles.settingsSectionTitle}>工作区文件读写安全边界</h3>
        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>允许访问工作区以外的任意路径（高级）</span>
            <span className={styles.settingHint}>默认关闭，锁定在当前选定工作区根目录内以防误改系统文件</span>
          </div>
          <input
            type="checkbox"
            checked={draft.allowOutsideWorkspace}
            onChange={(e) => setDraft({ ...draft, allowOutsideWorkspace: e.target.checked })}
          />
        </div>
        <div className={styles.settingLabel}>
          <span>额外允许访问的白名单目录（每行一个绝对路径）</span>
        </div>
        <textarea
          className={styles.textareaInput}
          placeholder="例如：D:\SharedDocs"
          value={extraDirsText}
          onChange={(e) => setExtraDirsText(e.target.value)}
        />
      </section>

      {/* Git Commit AI */}
      <section className={styles.settingsSection}>
        <h3 className={styles.settingsSectionTitle}>Git 提交信息生成（可选外部模型）</h3>
        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span>启用外部 OpenAI 兼容接口生成中文提交信息</span>
            <span className={styles.settingHint}>关闭或未配密钥时，默认零延迟使用本地结构化 Conventional Commits 草稿</span>
          </div>
          <input
            type="checkbox"
            checked={draft.commitAi.enabled}
            onChange={(e) =>
              setDraft({ ...draft, commitAi: { ...draft.commitAi, enabled: e.target.checked } })
            }
          />
        </div>
        <div className={styles.settingRow}>
          <span style={{ width: 90, fontSize: 12 }}>API Base URL</span>
          <input
            className={styles.textInput}
            style={{ flex: 1 }}
            value={draft.commitAi.baseUrl}
            onChange={(e) =>
              setDraft({ ...draft, commitAi: { ...draft.commitAi, baseUrl: e.target.value } })
            }
          />
        </div>
        <div className={styles.settingRow}>
          <span style={{ width: 90, fontSize: 12 }}>模型名称</span>
          <input
            className={styles.textInput}
            style={{ flex: 1 }}
            value={draft.commitAi.model}
            onChange={(e) =>
              setDraft({ ...draft, commitAi: { ...draft.commitAi, model: e.target.value } })
            }
          />
        </div>
        <div className={styles.settingRow}>
          <span style={{ width: 90, fontSize: 12 }}>API Key</span>
          <input
            type="password"
            className={styles.textInput}
            style={{ flex: 1 }}
            placeholder={
              draft.commitAi.hasApiKey
                ? `已配置 (${draft.commitAi.apiKeyHint})，留空则保持不变`
                : '输入 API Key（仅存在本机插件数据目录）'
            }
            value={newApiKey}
            onChange={(e) => setNewApiKey(e.target.value)}
          />
        </div>
      </section>

      {/* Open With Apps */}
      <section className={styles.settingsSection}>
        <h3 className={styles.settingsSectionTitle}>外部应用「打开方式」</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {draft.openWithApps.map((app) => (
            <div key={app.id} className={styles.settingRow}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ fontSize: 12 }}>{app.label}</strong>
                <div className="bsb-mono bsb-truncate" style={{ fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
                  {app.command} {app.argsTemplate.join(' ')}
                </div>
              </div>
              {!app.builtin && (
                <button
                  className="bsb-icon-btn"
                  title="移除"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      openWithApps: draft.openWithApps.filter((a) => a.id !== app.id),
                    })
                  }
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <input
            className={styles.textInput}
            placeholder="名称（如 Notepad++）"
            value={newAppLabel}
            onChange={(e) => setNewAppLabel(e.target.value)}
          />
          <input
            className={styles.textInput}
            style={{ flex: 1 }}
            placeholder="可执行文件路径或命令"
            value={newAppCmd}
            onChange={(e) => setNewAppCmd(e.target.value)}
          />
          <input
            className={styles.textInput}
            style={{ width: 120 }}
            placeholder="参数模板 {path}"
            value={newAppArgs}
            onChange={(e) => setNewAppArgs(e.target.value)}
          />
          <button className="bsb-btn" onClick={addCustomApp}>
            <Plus size={12} /> 添加
          </button>
        </div>
      </section>

      {/* Start Page Cards & Tabs */}
      <section className={styles.settingsSection}>
        <h3 className={styles.settingsSectionTitle}>开始页卡片排序与页签开关</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {draft.startPageCards.map((cid, idx) => (
            <div key={cid} className={styles.settingRow}>
              <span style={{ fontSize: 12 }}>{CARD_LABELS[cid] ?? cid}</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  className="bsb-icon-btn"
                  disabled={idx === 0}
                  onClick={() => moveCard(idx, -1)}
                  title="上移"
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  className="bsb-icon-btn"
                  disabled={idx === draft.startPageCards.length - 1}
                  onClick={() => moveCard(idx, 1)}
                  title="下移"
                >
                  <ArrowDown size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
