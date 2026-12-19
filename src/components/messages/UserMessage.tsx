import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { IconCheckedOutline14, IconEditOutline16 } from '../base/icons.js'
import { getFileViewType, isImage } from '../../services/attachments.js'
import { createPhotoGroup } from '../photoView/photoGroup.js'
import { editMessage, retryUpload } from '../../services/chat/store.js'
import { describeGenuiAction, parseGenuiActionMessage } from '../../services/genui.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { UserMessage as UserMessageType } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import { MessageFile } from './MessageFile.js'
import { CopyButton } from './CopyButton.js'
import styles from './UserMessage.module.css'

export const UserMessage = memo(function UserMessage({
  sessionId,
  message,
  retryUploadId,
  isFirst,
  isLast,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: UserMessageType
  /** 回答因补传附件失败可重试时为该回答 id */
  retryUploadId: string | null
  isFirst: boolean
  isLast: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const isMobile = useIsMobile()
  // 刚发出的消息播一次入场动画；读历史记录或切会话时整页淡入即可
  const [enter] = useState(() => Date.now() - message.createdAt < 1000)
  const canSend = !busy && (draft.trim() !== '' || message.files.length > 0)
  // 同一条消息里的图片共用一个查看器分组，按附件顺序左右切换
  const photoGroup = useMemo(
    () =>
      createPhotoGroup(
        message.files.filter((file) => isImage(getFileViewType(file.name))).map((file) => file.id)
      ),
    [message.files]
  )
  const actionSegments = useMemo(() => parseGenuiActionMessage(message.content), [message.content])

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (editing && textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 202)}px`
    }
  }, [editing, draft])

  const sendEdit = () => {
    if (canSend && ensureApiKey() && editMessage(sessionId, message.id, draft.trim())) {
      stopReadAloud()
      setEditing(false)
    }
  }

  return (
    <div className={clsx(styles.container, isFirst && styles.isFirst, enter && styles.enter)}>
      {message.files.length > 0 ? (
        <div
          className={clsx(
            styles.files,
            message.files.some((file) => !isImage(getFileViewType(file.name))) &&
              styles.filesWithDocuments
          )}
        >
          {message.files.map((file) => (
            <MessageFile
              key={file.id}
              file={file}
              photoGroup={photoGroup}
              onRetry={retryUploadId ? () => retryUpload(sessionId, retryUploadId) : null}
            />
          ))}
        </div>
      ) : null}
      {editing ? (
        <div className={styles.editor}>
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            aria-label={t('editMessage')}
            autoFocus
            rows={1}
            value={draft}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return
              }
              if (event.key === 'Escape') {
                setEditing(false)
              } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !isMobile) {
                event.preventDefault()
                sendEdit()
              }
            }}
          />
          <div className={styles.editorActions}>
            <Button size="s" variant="outlined" onClick={() => setEditing(false)}>
              {t('cancel')}
            </Button>
            <Button size="s" disabled={!canSend} onClick={sendEdit}>
              {t('send')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {message.content ? (
            actionSegments ? (
              <div className={styles.segments}>
                {actionSegments.map((segment, index) =>
                  segment.type === 'text' ? (
                    <div key={`text-${index}`} className={styles.bubble}>
                      {segment.text}
                    </div>
                  ) : (
                    <GenuiActionBubble key={`action-${index}`} payload={segment.payload} />
                  )
                )}
              </div>
            ) : (
              <div className={styles.bubble}>{message.content}</div>
            )
          ) : null}
          <div className={styles.bottom}>
            <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
              {message.content ? <CopyButton text={message.content} /> : null}
              <IconButton
                icon={<IconEditOutline16 />}
                tooltip={t('editMessage')}
                tooltipPlacement="bottom"
                disabled={busy}
                onClick={() => {
                  setDraft(message.content)
                  setEditing(true)
                }}
              />
            </div>
            <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          </div>
        </>
      )}
    </div>
  )
})

const GenuiActionBubble = ({ payload }: { payload: Record<string, unknown> }) => {
  const t = useTranslate()
  const { title, state, submitted, details } = describeGenuiAction(payload)
  const stateLabel =
    state === 'checked'
      ? t('genuiActionChecked')
      : state === 'unchecked'
        ? t('genuiActionUnchecked')
        : state === 'enabled'
          ? t('genuiActionEnabled')
          : state === 'disabled'
            ? t('genuiActionDisabled')
            : null
  const heading = title ?? stateLabel
  return (
    <div className={styles.actionCard}>
      <div className={styles.actionHeader}>
        <span className={styles.actionIcon}>
          <IconCheckedOutline14 />
        </span>
        <span>{t(submitted ? 'genuiActionSubmitted' : 'genuiActionSent')}</span>
      </div>
      {heading ? <div className={styles.actionTitle}>{heading}</div> : null}
      {details.length > 0 ? (
        <dl className={styles.actionDetails}>
          {details.map((detail, index) => (
            <div key={`${detail.label}-${index}`} className={styles.actionRow}>
              <dt>
                {detail.label === 'question'
                  ? t('genuiActionQuestion')
                  : detail.label === 'name'
                    ? t('genuiActionName')
                    : detail.label}
              </dt>
              <dd>
                {typeof detail.value === 'boolean'
                  ? t(detail.value ? 'genuiActionYes' : 'genuiActionNo')
                  : detail.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  )
}
