import { useState, useEffect, useRef, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useConnectionStore } from './connection-store';
import { useFilePicker } from '../../shared/hooks/useFilePicker';
import type { ServerConnection, ConnectionSaveDTO } from './connection-types';
import { DEFAULT_CONNECTION_ICON } from './connection-icon-meta';
import { CONNECTION_ICON_OPTIONS, getConnectionIconOption } from './connection-icons';
import styles from './NewConnectionModal.module.css';

type FieldErrors = Partial<Record<'connectionName' | 'host' | 'username' | 'privateKey', string>>;

interface NewConnectionModalProps {
  open: boolean;
  editing: ServerConnection | null;
  /** 新建时的预填值（Quick Connect 场景） */
  initialValues?: Partial<ConnectionSaveDTO>;
  credentialNotice?: string;
  onClose: () => void;
}

const DEFAULT_FORM: ConnectionSaveDTO = {
  connectionName: '',
  host: '',
  port: 22,
  username: 'root',
  authType: 1,
  credentialKind: 'password',
  executionTarget: 'remote_terminal',
  remoteInitialPath: '',
  icon: DEFAULT_CONNECTION_ICON,
  password: '',
  groupId: '',
  remark: '',
};

function resolveCredentialKind(form: ConnectionSaveDTO) {
  if (form.credentialKind) return form.credentialKind;
  return form.authType === 1 ? 'password' : 'private_key';
}

function NewConnectionModal({
  open,
  editing,
  initialValues,
  credentialNotice,
  onClose,
}: NewConnectionModalProps) {
  const { addConnection, editConnection, groups, loadConnections } = useConnectionStore();
  const [form, setForm] = useState<ConnectionSaveDTO>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const iconPickerRef = useRef<HTMLDivElement | null>(null);
  const { pickFile, fileInputRef } = useFilePicker({
    filters: [{ name: 'SSH Keys', extensions: ['pem', 'key', 'pub', 'txt', 'ppk'] }],
  });
  const [keyFileName, setKeyFileName] = useState('');

  /** 选择私钥文件并填入 form */
  const handlePickKeyFile = async () => {
    const result = await pickFile();
    if (result) {
      updateField('privateKey', result.content);
      updateField('privateKeyPath', result.path);
      setKeyFileName(result.path);
    }
  };

  useEffect(() => {
    if (open && groups.length === 0) {
      loadConnections();
    }
  }, [groups.length, loadConnections, open]);

  useEffect(() => {
    const fallbackGroupId = groups[0]?.groupId ?? '';
    if (editing) {
      setForm({
        connectionId: editing.connectionId,
        connectionName: editing.connectionName,
        host: editing.host,
        port: editing.port,
        username: editing.username,
        authType: editing.authType,
        credentialKind:
          editing.credentialKind ?? (editing.authType === 1 ? 'password' : 'private_key'),
        executionTarget: editing.executionTarget ?? 'remote_terminal',
        remoteInitialPath: editing.remoteInitialPath ?? '',
        icon: editing.icon ?? DEFAULT_CONNECTION_ICON,
        sortOrder: editing.sortOrder ?? undefined,
        password: '',
        groupId: editing.groupId ?? fallbackGroupId,
        remark: editing.remark || '',
      });
    } else {
      setForm({ ...DEFAULT_FORM, groupId: fallbackGroupId, ...initialValues });
    }
    setFieldErrors({});
    setFormError('');
    setIconPickerOpen(false);
    setKeyFileName(
      editing?.credentialKind === 'private_key' && editing.credentialStatus === 'bound'
        ? '已绑定本机私钥'
        : ''
    );
  }, [editing, groups, initialValues, open]);

  useEffect(() => {
    if (!iconPickerOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!iconPickerRef.current?.contains(event.target as Node)) {
        setIconPickerOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [iconPickerOpen]);

  const updateField = <K extends keyof ConnectionSaveDTO>(key: K, value: ConnectionSaveDTO[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key as keyof FieldErrors];
      return next;
    });
    setFormError('');
  };

  const updateCredentialKind = (
    credentialKind: NonNullable<ConnectionSaveDTO['credentialKind']>
  ) => {
    setForm((prev) => ({
      ...prev,
      credentialKind,
      authType: credentialKind === 'password' ? 1 : 2,
      password: credentialKind === 'password' ? prev.password : '',
      privateKey: credentialKind === 'private_key' ? prev.privateKey : '',
      privateKeyPath: credentialKind === 'private_key' ? prev.privateKeyPath : '',
    }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setFormError('');
    const credentialKind = resolveCredentialKind(form);

    const nextFieldErrors: FieldErrors = {};
    if (!form.connectionName.trim()) nextFieldErrors.connectionName = '请填写连接名称';
    if (!form.host.trim()) nextFieldErrors.host = '请填写主机地址';
    if (!form.username.trim()) nextFieldErrors.username = '请填写用户名';
    if (
      credentialKind === 'private_key' &&
      !form.privateKey &&
      editing?.credentialStatus !== 'bound'
    ) {
      nextFieldErrors.privateKey = '请选择本机私钥文件';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setSubmitting(true);
    try {
      if (editing) {
        await editConnection(form);
      } else {
        await addConnection(form);
      }
      onClose();
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes('私钥')) {
        setFieldErrors({ privateKey: message });
        return;
      }
      setFormError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const selectedIcon = getConnectionIconOption(form.icon ?? DEFAULT_CONNECTION_ICON);

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.modal}>
          <div className={styles.modalHead}>
            <div className={styles.titleWrap}>
              <Dialog.Title className={styles.title}>
                {editing ? '编辑连接' : '新建连接'}
              </Dialog.Title>
            </div>
            <Dialog.Close className={styles.closeBtn} title="关闭">
              <svg viewBox="0 0 24 24">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </Dialog.Close>
          </div>

          <div className={styles.modalBody}>
            <form className={styles.form} onSubmit={handleSubmit}>
              {/* 名称 / 图标 */}
              <div className={styles.nameIconRow}>
                <div className={styles.field}>
                  <label className={styles.label}>
                    名称 <span className={styles.required}>*</span>
                  </label>
                  <input
                    className={styles.input}
                    type="text"
                    placeholder="给这个连接起个名字"
                    value={form.connectionName}
                    onChange={(e) => updateField('connectionName', e.target.value)}
                  />
                  {fieldErrors.connectionName && (
                    <div className={styles.fieldError}>{fieldErrors.connectionName}</div>
                  )}
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>图标</label>
                  <div ref={iconPickerRef} className={styles.iconPicker}>
                    <button
                      type="button"
                      className={styles.iconSelectButton}
                      title={selectedIcon.label}
                      aria-label={`图标：${selectedIcon.label}`}
                      aria-expanded={iconPickerOpen}
                      onClick={() => setIconPickerOpen((value) => !value)}
                    >
                      {selectedIcon.icon}
                      <svg className={styles.iconChevron} viewBox="0 0 24 24">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                    {iconPickerOpen && (
                      <div className={styles.iconMenu}>
                        {CONNECTION_ICON_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            className={`${styles.iconOption} ${
                              (form.icon ?? DEFAULT_CONNECTION_ICON) === option.value
                                ? styles.iconOptionActive
                                : ''
                            }`}
                            title={option.label}
                            aria-label={option.label}
                            aria-pressed={(form.icon ?? DEFAULT_CONNECTION_ICON) === option.value}
                            onClick={() => {
                              updateField('icon', option.value);
                              setIconPickerOpen(false);
                            }}
                          >
                            {option.icon}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 主机 / 端口 */}
              <div className={styles.row2}>
                <div className={styles.field}>
                  <label className={styles.label}>
                    主机 <span className={styles.required}>*</span>
                  </label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type="text"
                      placeholder="IP 或域名"
                      value={form.host}
                      onChange={(e) => updateField('host', e.target.value)}
                    />
                  </div>
                  {fieldErrors.host && <div className={styles.fieldError}>{fieldErrors.host}</div>}
                </div>
                <div className={styles.field} style={{ maxWidth: 120 }}>
                  <label className={styles.label}>
                    端口 <span className={styles.required}>*</span>
                  </label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <rect x="4" y="5" width="16" height="11" rx="2" />
                      <path d="M9 20h6M12 16v4" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type="number"
                      min={1}
                      max={65535}
                      value={form.port}
                      onChange={(e) => updateField('port', Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>

              {/* 用户名 */}
              <div className={styles.field}>
                <label className={styles.label}>
                  用户名 <span className={styles.required}>*</span>
                </label>
                <div className={styles.inputWrap}>
                  <svg className={styles.inputIcon} viewBox="0 0 24 24">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
                  </svg>
                  <input
                    className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                    type="text"
                    placeholder="登录用户名"
                    value={form.username}
                    onChange={(e) => updateField('username', e.target.value)}
                  />
                </div>
                {fieldErrors.username && (
                  <div className={styles.fieldError}>{fieldErrors.username}</div>
                )}
              </div>

              {/* 认证方式 */}
              <div className={styles.field}>
                <label className={styles.label}>认证方式</label>
                <div className={styles.segGroup}>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${
                      resolveCredentialKind(form) === 'password' ? styles.segActive : ''
                    }`}
                    onClick={() => updateCredentialKind('password')}
                  >
                    <svg viewBox="0 0 24 24">
                      <rect x="5" y="11" width="14" height="9" rx="2" />
                      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                    </svg>
                    密码
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${
                      resolveCredentialKind(form) === 'private_key' ? styles.segActive : ''
                    }`}
                    onClick={() => updateCredentialKind('private_key')}
                  >
                    <svg viewBox="0 0 24 24">
                      <circle cx="8" cy="15" r="4" />
                      <path d="m11 12 8-8M16 7l3 3M19 4l1.5 1.5" />
                    </svg>
                    密钥
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${
                      resolveCredentialKind(form) === 'ssh_agent' ? styles.segActive : ''
                    }`}
                    onClick={() => updateCredentialKind('ssh_agent')}
                  >
                    <svg viewBox="0 0 24 24">
                      <circle cx="8" cy="15" r="4" />
                      <path d="m11 12 8-8M15 8l1.5 1.5M18 5l1.5 1.5" />
                    </svg>
                    Agent
                  </button>
                </div>
              </div>

              {/* 分组 */}
              <div className={styles.field}>
                <label className={styles.label}>分组</label>
                <select
                  className={`${styles.input} ${styles.select}`}
                  value={form.groupId ?? ''}
                  onChange={(e) => updateField('groupId', e.target.value)}
                >
                  <option value="">未分组</option>
                  {groups.map((group) => (
                    <option key={group.groupId} value={group.groupId}>
                      {group.groupName}
                    </option>
                  ))}
                </select>
              </div>

              {/* 密码 / 私钥 */}
              {resolveCredentialKind(form) === 'password' ? (
                <div className={styles.field}>
                  <label className={styles.label}>
                    密码<span className={styles.labelOpt}>（可选保存）</span>
                  </label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <rect x="5" y="11" width="14" height="9" rx="2" />
                      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type="password"
                      placeholder={
                        editing?.credentialStatus === 'bound'
                          ? '留空则保留已保存密码'
                          : '留空则连接后在终端输入'
                      }
                      value={form.password ?? ''}
                      onChange={(e) => updateField('password', e.target.value)}
                    />
                  </div>
                </div>
              ) : resolveCredentialKind(form) === 'private_key' ? (
                <div className={styles.authRow}>
                  <div className={styles.field}>
                    <label className={styles.label}>
                      私钥文件 <span className={styles.required}>*</span>
                    </label>
                    <div className={styles.inputWrap}>
                      <svg className={styles.inputIcon} viewBox="0 0 24 24">
                        <circle cx="8" cy="15" r="4" />
                        <path d="m11 12 8-8M16 7l3 3M19 4l1.5 1.5" />
                      </svg>
                      <input
                        className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                        type="text"
                        placeholder="选择本地私钥文件"
                        value={keyFileName}
                        readOnly
                      />
                      <button type="button" className={styles.fileBtn} onClick={handlePickKeyFile}>
                        <svg viewBox="0 0 24 24">
                          <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" />
                        </svg>
                        选择
                      </button>
                    </div>
                    {fieldErrors.privateKey && (
                      <div className={styles.fieldError}>{fieldErrors.privateKey}</div>
                    )}
                    {!fieldErrors.privateKey && credentialNotice && (
                      <div className={styles.fieldNotice}>{credentialNotice}</div>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pem,.key,.pub,.txt,.ppk,*"
                    className={styles.hiddenFileInput}
                    tabIndex={-1}
                  />
                </div>
              ) : resolveCredentialKind(form) === 'ssh_agent' ? (
                <div className={styles.field}>
                  <label className={styles.label}>SSH Agent</label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <circle cx="8" cy="15" r="4" />
                      <path d="m11 12 8-8M15 8l1.5 1.5M18 5l1.5 1.5" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type="text"
                      value="使用本机 ssh-agent"
                      readOnly
                    />
                  </div>
                  {credentialNotice && <div className={styles.fieldNotice}>{credentialNotice}</div>}
                </div>
              ) : null}

              {/* 远程初始路径 */}
              <div className={styles.field}>
                <label className={styles.label}>
                  远程初始路径<span className={styles.labelOpt}>（可选）</span>
                </label>
                <div className={styles.inputWrap}>
                  <svg className={styles.inputIcon} viewBox="0 0 24 24">
                    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" />
                  </svg>
                  <input
                    className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                    type="text"
                    placeholder="连接后默认打开的目录"
                    value={form.remoteInitialPath ?? ''}
                    onChange={(e) => updateField('remoteInitialPath', e.target.value)}
                  />
                </div>
              </div>

              {formError && <div className={styles.errorMsg}>{formError}</div>}
            </form>
          </div>

          <div className={styles.modalFoot}>
            <span className={styles.footInfo}>填写服务器信息以建立连接</span>
            <div className={styles.footActions}>
              <button type="button" className={styles.btnGhost} onClick={onClose}>
                取消
              </button>
              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={submitting}
                onClick={handleSubmit}
              >
                <svg viewBox="0 0 24 24">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                {submitting ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default NewConnectionModal;
