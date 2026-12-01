import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Music2,
  Play,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Language } from '../types';
import {
  clearCustomOrderSound,
  getCustomOrderSound,
  getOrderSoundPreset,
  ORDER_SOUND_PRESETS,
  OrderAlertSoundScope,
  OrderSoundPresetId,
  previewOrderSoundPreset,
  setCustomOrderSound,
  setOrderSoundPreset,
} from '../engine/onlineOrdering';

const MAX_CUSTOM_AUDIO_BYTES = 1.5 * 1024 * 1024; // 1.5 MB

interface Props {
  isOpen: boolean;
  onClose: () => void;
  scope: OrderAlertSoundScope;
  lang: Language;
  soundEnabled: boolean;
  onToggleSoundEnabled: () => void;
  theme?: 'light' | 'dark';
}

export const OrderSoundPickerModal: React.FC<Props> = ({
  isOpen,
  onClose,
  scope,
  lang,
  soundEnabled,
  onToggleSoundEnabled,
  theme = 'light',
}) => {
  const [selectedPreset, setSelectedPreset] = useState<OrderSoundPresetId>(() =>
    getOrderSoundPreset(scope)
  );
  const [customSound, setCustomSound] = useState<{ dataUrl: string; fileName: string } | null>(() =>
    getCustomOrderSound(scope)
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPreset(getOrderSoundPreset(scope));
    setCustomSound(getCustomOrderSound(scope));
    setUploadError(null);
  }, [isOpen, scope]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const isDark = theme === 'dark';

  const handleSelectPreset = (presetId: Exclude<OrderSoundPresetId, 'custom'>) => {
    setUploadError(null);
    setOrderSoundPreset(scope, presetId);
    setSelectedPreset(presetId);
    previewOrderSoundPreset(presetId, scope);
  };

  const handleSelectCustom = () => {
    if (!customSound) return;
    setUploadError(null);
    setOrderSoundPreset(scope, 'custom');
    setSelectedPreset('custom');
    previewOrderSoundPreset('custom', scope);
  };

  const handleUploadCustomFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);

    if (file.size > MAX_CUSTOM_AUDIO_BYTES) {
      setUploadError(
        lang === 'th'
          ? 'ไฟล์เสียงใหญ่เกินไป กรุณาเลือกไฟล์ขนาดไม่เกิน 1.5 MB'
          : 'Audio file is too large (max 1.5 MB).'
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result.startsWith('data:audio/')) {
        setUploadError(
          lang === 'th'
            ? 'รองรับเฉพาะไฟล์เสียง (.mp3, .wav, .m4a, .ogg)'
            : 'Please upload a valid audio file (.mp3, .wav, .m4a, .ogg).'
        );
        return;
      }
      const saved = setCustomOrderSound(scope, result, file.name);
      if (!saved.ok) {
        setUploadError(
          lang === 'th'
            ? 'พื้นที่จัดเก็บบนเบราว์เซอร์เต็ม กรุณาเลือกไฟล์เสียงที่มีขนาดเล็กลง'
            : 'Browser storage limit reached. Please choose a smaller audio clip.'
        );
        return;
      }
      setCustomSound({ dataUrl: result, fileName: file.name });
      setSelectedPreset('custom');
      previewOrderSoundPreset('custom', scope);
    };
    reader.onerror = () => {
      setUploadError(
        lang === 'th' ? 'ไม่สามารถอ่านไฟล์เสียงได้' : 'Failed to read the selected audio file.'
      );
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveCustom = () => {
    clearCustomOrderSound(scope);
    setCustomSound(null);
    const nextPreset = getOrderSoundPreset(scope);
    setSelectedPreset(nextPreset);
    setUploadError(null);
  };

  const modalContent = (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'th' ? 'เลือกเสียงแจ้งเตือน' : 'Alert Sound Settings'}
        className={`relative z-10 w-full max-w-md rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[88dvh] ${
          isDark
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Header */}
        <div
          className={`px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50/80'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isDark
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-orange-100 text-orange-600'
              }`}
            >
              <Music2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                {lang === 'th' ? 'เลือกเสียงแจ้งเตือน' : 'Choose Alert Sound'}
              </h3>
              <p
                className={`text-[11px] truncate ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {scope === 'rider'
                  ? lang === 'th'
                    ? 'เสียงเตือนเมื่อมีงานจัดส่ง Rider เข้ามา'
                    : 'Alert tone for incoming Rider delivery jobs'
                  : lang === 'th'
                  ? 'เสียงเตือนเมื่อมีออเดอร์เข้าที่ POS หน้าร้าน'
                  : 'Alert tone for incoming POS & online orders'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'th' ? 'ปิด' : 'Close'}
            className={`p-1.5 rounded-xl cursor-pointer transition-colors ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto overscroll-contain">
          {/* Master Mute/Unmute Toggle */}
          <div
            className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
              isDark
                ? 'bg-slate-800/70 border-slate-700'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {soundEnabled ? (
                <Volume2
                  className={`w-4 h-4 shrink-0 ${
                    isDark ? 'text-emerald-400' : 'text-emerald-600'
                  }`}
                />
              ) : (
                <VolumeX className="w-4 h-4 shrink-0 text-slate-400" />
              )}
              <span className="text-xs font-bold truncate">
                {soundEnabled
                  ? lang === 'th'
                    ? 'เปิดเสียงแจ้งเตือนอยู่'
                    : 'Alert Sound Enabled'
                  : lang === 'th'
                  ? 'ปิดเสียงแจ้งเตือนอยู่'
                  : 'Alert Sound Muted'}
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleSoundEnabled}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors shrink-0 ${
                soundEnabled
                  ? isDark
                    ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : isDark
                  ? 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                  : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
              }`}
            >
              {soundEnabled
                ? lang === 'th'
                  ? 'ปิดเสียง'
                  : 'Mute'
                : lang === 'th'
                ? 'เปิดเสียง'
                : 'Unmute'}
            </button>
          </div>

          {/* Built-in Presets */}
          <div className="space-y-2">
            <div
              className={`text-[11px] font-bold uppercase tracking-wider px-1 ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {lang === 'th' ? 'เสียงแจ้งเตือนมาตรฐาน (กดเพื่อฟังตัวอย่าง)' : 'Built-in Sounds (Tap to Preview)'}
            </div>

            <div className="space-y-2">
              {ORDER_SOUND_PRESETS.map((preset) => {
                const isSelected = selectedPreset === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`rounded-2xl border p-3 flex items-center justify-between gap-2 transition-all ${
                      isSelected
                        ? isDark
                          ? 'bg-emerald-500/15 border-emerald-400 text-white'
                          : 'bg-orange-50 border-orange-400 text-slate-900'
                        : isDark
                        ? 'bg-slate-800/50 border-slate-800 hover:border-slate-700 text-slate-200'
                        : 'bg-white border-slate-200 hover:border-orange-200 text-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      className="flex-1 flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
                    >
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                          isSelected
                            ? isDark
                              ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                              : 'bg-orange-500 border-orange-500 text-white'
                            : isDark
                            ? 'border-slate-600 bg-slate-900'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold truncate">
                          {lang === 'th' ? preset.nameTh : preset.nameEn}
                        </div>
                        <div
                          className={`text-[11px] truncate ${
                            isDark ? 'text-slate-400' : 'text-slate-500'
                          }`}
                        >
                          {lang === 'th' ? preset.descTh : preset.descEn}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      aria-label={lang === 'th' ? `ฟังตัวอย่าง ${preset.nameTh}` : `Preview ${preset.nameEn}`}
                      className={`p-2 rounded-xl border shrink-0 cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-emerald-400'
                          : 'bg-slate-50 hover:bg-orange-100 border-slate-200 text-orange-600'
                      }`}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Custom Uploaded Audio */}
          <div className="space-y-2">
            <div
              className={`text-[11px] font-bold uppercase tracking-wider px-1 ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {lang === 'th' ? 'อัปโหลดไฟล์เสียงเอง (.mp3 / .wav)' : 'Custom Audio File (.mp3 / .wav)'}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              onChange={handleUploadCustomFile}
              className="hidden"
            />

            {customSound ? (
              <div
                className={`rounded-2xl border p-3 flex items-center justify-between gap-2 ${
                  selectedPreset === 'custom'
                    ? isDark
                      ? 'bg-emerald-500/15 border-emerald-400 text-white'
                      : 'bg-orange-50 border-orange-400 text-slate-900'
                    : isDark
                    ? 'bg-slate-800/50 border-slate-800 text-slate-200'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={handleSelectCustom}
                  className="flex-1 flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
                >
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                      selectedPreset === 'custom'
                        ? isDark
                          ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                          : 'bg-orange-500 border-orange-500 text-white'
                        : isDark
                        ? 'border-slate-600 bg-slate-900'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {selectedPreset === 'custom' && <Check className="w-3 h-3 stroke-[3]" />}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">
                      {lang === 'th' ? 'เสียงที่อัปโหลดเอง' : 'Uploaded Sound'}
                    </div>
                    <div
                      className={`text-[11px] truncate ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {customSound.fileName}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleSelectCustom}
                    aria-label={lang === 'th' ? 'ฟังเสียงที่อัปโหลด' : 'Play uploaded sound'}
                    className={`p-2 rounded-xl border cursor-pointer ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-emerald-400'
                        : 'bg-slate-50 hover:bg-orange-100 border-slate-200 text-orange-600'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title={lang === 'th' ? 'เปลี่ยนไฟล์เสียง' : 'Replace audio file'}
                    className={`p-2 rounded-xl border cursor-pointer ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveCustom}
                    title={lang === 'th' ? 'ลบไฟล์เสียง' : 'Remove audio file'}
                    className={`p-2 rounded-xl border cursor-pointer ${
                      isDark
                        ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-300'
                        : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-600'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`w-full py-3 px-4 rounded-2xl border border-dashed text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  isDark
                    ? 'border-slate-700 bg-slate-800/40 hover:bg-slate-800 text-slate-300'
                    : 'border-slate-300 bg-slate-50 hover:bg-orange-50/70 text-slate-700'
                }`}
              >
                <Upload className="w-4 h-4" />
                <span>
                  {lang === 'th'
                    ? 'เลือกไฟล์เสียงจากเครื่อง (.mp3, .wav, .m4a)'
                    : 'Upload Sound from Device (.mp3, .wav, .m4a)'}
                </span>
              </button>
            )}

            {uploadError && (
              <div className="text-xs font-semibold text-rose-500 px-1">{uploadError}</div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className={`px-5 py-3.5 border-t flex items-center justify-between gap-2 shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50'
          }`}
        >
          <button
            type="button"
            onClick={() => previewOrderSoundPreset(selectedPreset, scope)}
            className={`px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-emerald-300'
                : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-800'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>{lang === 'th' ? 'ทดสอบเสียงที่เลือก' : 'Test Sound'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${
              isDark
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-orange-600 hover:bg-orange-700 text-white'
            }`}
          >
            {lang === 'th' ? 'ตกลง' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
