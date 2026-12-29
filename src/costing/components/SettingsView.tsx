import React, { useState } from 'react';
import {
  Save,
  ShieldCheck,
  Package,
  Store,
  CheckCircle2,
  Smartphone,
  Image as ImageIcon,
  Sparkles,
} from 'lucide-react';
import { RestaurantSettings } from '../types';
import { deriveGpMultiplierFromSettings } from '../services/calculationEngine';
import { NumericInput } from './common/NumericInput';
import { AppIconService } from '../services/appIconService';
import { useLanguage } from '../../contexts/LanguageContext';

interface SettingsViewProps {
  settings: RestaurantSettings;
  onSaveSettings: (settings: RestaurantSettings) => void;
  onOpenIconModal?: () => void;
  lang?: 'th' | 'en';
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSaveSettings,
  onOpenIconModal,
  lang: propLang,
}) => {
  const { lang: ctxLang } = useLanguage();
  const lang = propLang ?? ctxLang;
  const [localSettings, setLocalSettings] = useState<RestaurantSettings>(() => ({
    ...settings,
    restaurantName: settings.restaurantName || '',
    targetFoodCostPercent: settings.targetFoodCostPercent ?? 40,
    overheadRatePercent: settings.overheadRatePercent ?? 10,
    overheadCalculationBase: settings.overheadCalculationBase || 'SELLING_PRICE',
    defaultOverheadCost: settings.defaultOverheadCost ?? settings.defaultOverheadCostPerDish ?? 25,
    defaultOverheadCostPerDish: settings.defaultOverheadCostPerDish ?? settings.defaultOverheadCost ?? 25,
    packagingCostTakeaway: settings.packagingCostTakeaway ?? settings.takeawayPackagingCost ?? 5,
    takeawayPackagingCost: settings.takeawayPackagingCost ?? settings.packagingCostTakeaway ?? 5,
    vatRatePercent: settings.vatRatePercent ?? 7,
    incomeTaxRatePercent: settings.incomeTaxRatePercent ?? 20,
    grabFoodCommissionPercent: settings.grabFoodCommissionPercent ?? 30,
    lineManCommissionPercent: settings.lineManCommissionPercent ?? 25,
  }));
  const [savedSuccess, setSavedSuccess] = useState(false);

  React.useEffect(() => {
    setLocalSettings({
      ...settings,
      restaurantName: settings.restaurantName || '',
      targetFoodCostPercent: settings.targetFoodCostPercent ?? 40,
      overheadRatePercent: settings.overheadRatePercent ?? 10,
      overheadCalculationBase: settings.overheadCalculationBase || 'SELLING_PRICE',
      defaultOverheadCost: settings.defaultOverheadCost ?? settings.defaultOverheadCostPerDish ?? 25,
      defaultOverheadCostPerDish: settings.defaultOverheadCostPerDish ?? settings.defaultOverheadCost ?? 25,
      packagingCostTakeaway: settings.packagingCostTakeaway ?? settings.takeawayPackagingCost ?? 5,
      takeawayPackagingCost: settings.takeawayPackagingCost ?? settings.packagingCostTakeaway ?? 5,
      vatRatePercent: settings.vatRatePercent ?? 7,
      incomeTaxRatePercent: settings.incomeTaxRatePercent ?? 20,
      grabFoodCommissionPercent: settings.grabFoodCommissionPercent ?? 30,
      lineManCommissionPercent: settings.lineManCommissionPercent ?? 25,
    });
  }, [settings]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const gpOrVatChanged =
      (localSettings.grabFoodCommissionPercent ?? 30) !== (settings.grabFoodCommissionPercent ?? 30) ||
      (localSettings.lineManCommissionPercent ?? 25) !== (settings.lineManCommissionPercent ?? 25) ||
      (localSettings.robinhoodCommissionPercent ?? 0) !== (settings.robinhoodCommissionPercent ?? 0) ||
      (localSettings.vatRatePercent ?? 7) !== (settings.vatRatePercent ?? 7) ||
      (localSettings.commissionVatAsCost ?? localSettings.grabFoodCommissionHasVat ?? true) !==
        (settings.commissionVatAsCost ?? settings.grabFoodCommissionHasVat ?? true) ||
      !localSettings.gpMultiplierMigrated;

    const nextSettings: RestaurantSettings = gpOrVatChanged
      ? {
          ...localSettings,
          grabPriceMultiplier: deriveGpMultiplierFromSettings(localSettings, 'grab'),
          linemanPriceMultiplier: deriveGpMultiplierFromSettings(localSettings, 'lineman'),
          robinhoodPriceMultiplier: deriveGpMultiplierFromSettings(localSettings, 'robinhood'),
          gpMultiplierMigrated: true,
        }
      : {
          ...localSettings,
          gpMultiplierMigrated: true,
        };

    setLocalSettings(nextSettings);
    onSaveSettings(nextSettings);
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  return (
    <div className="space-y-4 pb-8">
      {/* Header */}
      <div className="bg-white/5 backdrop-blur-xl border border-white/10 p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-2xl font-bold text-white tracking-tight">
          {lang === 'en' ? 'Costing & Benchmark Settings' : 'ตั้งค่าระบบร้าน (Restaurant System Settings)'}
        </h1>

        <button
          type="submit"
          form="settings-form"
          className="px-5 py-2.5 bg-[#F27D26] hover:bg-[#d96817] text-black rounded-xl text-xs font-bold shadow-lg shadow-[#F27D26]/20 transition-all flex items-center gap-2 cursor-pointer self-start sm:self-auto"
        >
          <Save className="w-4 h-4" />
          <span>{lang === 'en' ? 'Save Settings' : 'บันทึกการตั้งค่า'}</span>
        </button>
      </div>

      {savedSuccess && (
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-xs text-white font-bold flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span>
            {lang === 'en'
              ? 'Settings saved. All costing calculations have been updated.'
              : 'บันทึกการตั้งค่าระบบเรียบร้อยแล้ว การคำนวณทั้งหมดได้รับการปรับปรุงทันที'}
          </span>
        </div>
      )}

      <form id="settings-form" onSubmit={handleSave} className="space-y-4">
        {/* General Info */}
        <div className="bg-white/5 backdrop-blur-xl p-6 rounded-3xl border border-white/10 shadow-xl space-y-4">
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <Store className="w-5 h-5 text-[#F27D26]" />
            <h2 className="text-base font-bold text-white">
              {lang === 'en' ? 'Restaurant Profile & Cost Targets' : 'ข้อมูลร้านและเป้าหมายต้นทุน'}
            </h2>
          </div>


          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Restaurant Name' : 'ชื่อร้านอาหาร'}
              </label>
              <input
                type="text"
                required
                value={localSettings.restaurantName}
                onChange={(e) =>
                  setLocalSettings({ ...localSettings, restaurantName: e.target.value })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-medium text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Target Food Cost %' : 'เป้าหมาย Food Cost % (Target FC %)'}
              </label>
              <div className="relative">
                <NumericInput
                  type="number"
                  step="0.5"
                  required
                  value={localSettings.targetFoodCostPercent}
                  onChange={(e) =>
                    setLocalSettings({
                      ...localSettings,
                      targetFoodCostPercent: parseFloat(e.target.value) || 40,
                    })
                  }
                  className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 font-bold">
                  %
                </span>
              </div>
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Overhead Rate (%)' : 'อัตราโสหุ้ย (%) / Overhead rate (%)'}
              </label>
              <div className="relative">
                <NumericInput
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  required
                  value={localSettings.overheadRatePercent ?? 10}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value) || 0;
                    setLocalSettings({
                      ...localSettings,
                      overheadRatePercent: val,
                    });
                  }}
                  className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 font-bold">
                  %
                </span>
              </div>
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Calculate Overhead Based On' : 'คิดโสหุ้ยจาก / Calculate overhead based on'}
              </label>
              <select
                value={localSettings.overheadCalculationBase || 'SELLING_PRICE'}
                onChange={(e) =>
                  setLocalSettings({
                    ...localSettings,
                    overheadCalculationBase: e.target.value as 'SELLING_PRICE' | 'FOOD_COST',
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-medium text-white focus:outline-none focus:border-[#F27D26]"
              >
                <option value="SELLING_PRICE" className="bg-[#1a1a1a] text-white">
                  {lang === 'en'
                    ? 'Net Selling Price ex-VAT (Standard - DEFAULT)'
                    : 'ราคาขายสุทธิ / Selling price ex-VAT (มาตรฐานสากล - DEFAULT)'}
                </option>
                <option value="FOOD_COST" className="bg-[#1a1a1a] text-white">
                  {lang === 'en'
                    ? 'Food Cost Basis (Not Recommended)'
                    : 'ต้นทุนวัตถุดิบ / Food Cost (ไม่แนะนำ)'}
                </option>
              </select>
              <p className="text-[10px] text-white/40 mt-1">
                {lang === 'en'
                  ? 'International restaurant accounting calculates overhead as % of ex-VAT selling price.'
                  : 'มาตรฐานบัญชีร้านอาหารสากลกำหนดให้คำนวณโสหุ้ยเป็น % ของราคาขายสุทธิ (ex-VAT)'}
              </p>
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'VAT Rate (%)' : 'อัตรา VAT (%)'}
              </label>
              <div className="relative">
                <NumericInput
                  type="number"
                  step="any"
                  min="0"
                  max="20"
                  required
                  value={localSettings.vatRatePercent ?? 7}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setLocalSettings({
                      ...localSettings,
                      vatRatePercent: Number.isFinite(val) ? val : 0,
                    });
                  }}
                  className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 font-bold">
                  %
                </span>
              </div>
              <p className="text-[10px] text-white/40 mt-1">
                {lang === 'en'
                  ? 'Used for ex-VAT net price and delivery GP calculations'
                  : 'ใช้คำนวณราคาขายสุทธิ (ex-VAT) และค่า GP'}
              </p>
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Estimated Income Tax Rate (%)' : 'อัตราภาษีเงินได้ (ประมาณการ) (%)'}
              </label>
              <div className="relative">
                <NumericInput
                  type="number"
                  step="any"
                  min="0"
                  max="50"
                  required
                  value={localSettings.incomeTaxRatePercent ?? 20}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setLocalSettings({
                      ...localSettings,
                      incomeTaxRatePercent: Number.isFinite(val) ? val : 0,
                    });
                  }}
                  className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 font-bold">
                  %
                </span>
              </div>
              <p className="text-[10px] text-white/40 mt-1">
                {lang === 'en'
                  ? 'For internal profit estimation only; consult your accountant for tax filing.'
                  : 'ตัวเลขนี้เป็นการประมาณการเพื่อดูภาพรวม ไม่ใช่ตัวเลขสำหรับยื่นภาษี กรุณาปรึกษานักบัญชี'}
              </p>
            </div>

            {/* Optional Employer Social Security (SSO) */}
            <div className="sm:col-span-2 p-3 bg-black/30 rounded-2xl border border-white/10 space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(localSettings.socialSecurityEnabled)}
                  onChange={(e) =>
                    setLocalSettings({
                      ...localSettings,
                      socialSecurityEnabled: e.target.checked,
                      socialSecurityRatePercent: localSettings.socialSecurityRatePercent ?? 5,
                      socialSecurityCapWage: localSettings.socialSecurityCapWage ?? 15000,
                    })
                  }
                  className="mt-0.5 w-4 h-4 accent-[#F27D26] rounded"
                />
                <div>
                  <span className="font-bold text-white block">
                    {lang === 'en'
                      ? 'Include Employer Social Security (SSO)'
                      : 'รวมเงินสมทบประกันสังคมนายจ้าง (Employer Social Security)'}
                  </span>
                  <span className="text-[10px] text-white/50 block">
                    {lang === 'en'
                      ? 'Auto-calculated in labor cost (default 5%, wage cap 15,000 THB = max 750 THB/month)'
                      : 'คำนวณอัตโนมัติในต้นทุนพนักงาน (ค่าเริ่มต้น 5% เพดานฐานเงินเดือน 15,000 บาท = สูงสุด 750 บาท/เดือน)'}
                  </span>
                </div>
              </label>

              {localSettings.socialSecurityEnabled && (
                <div className="grid grid-cols-2 gap-3 pl-6 pt-1">
                  <div>
                    <label className="block text-[10px] font-bold text-white/70 mb-1">
                      {lang === 'en' ? 'SSO Rate (%)' : 'อัตราประกันสังคม (%)'}
                    </label>
                    <NumericInput
                      type="number"
                      step="0.5"
                      min="0"
                      max="20"
                      value={localSettings.socialSecurityRatePercent ?? 5}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setLocalSettings({
                          ...localSettings,
                          socialSecurityRatePercent: Number.isFinite(val) ? Math.max(0, Math.min(20, val)) : 5,
                        });
                      }}
                      className="w-full p-2 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-white/70 mb-1">
                      {lang === 'en' ? 'Salary Cap (THB)' : 'เพดานค่าจ้าง (บาท)'}
                    </label>
                    <NumericInput
                      type="number"
                      step="500"
                      min="0"
                      max="100000"
                      value={localSettings.socialSecurityCapWage ?? 15000}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setLocalSettings({
                          ...localSettings,
                          socialSecurityCapWage: Number.isFinite(val) ? Math.max(0, val) : 15000,
                        });
                      }}
                      className="w-full p-2 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Delivery Channels GP (Owner-Defined GP%) */}
        <div className="bg-white/5 backdrop-blur-xl p-6 rounded-3xl border border-white/10 shadow-xl space-y-4">
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <Package className="w-5 h-5 text-[#F27D26]" />
            <h2 className="text-base font-bold text-white">
              {lang === 'en'
                ? 'Sales Channels & Delivery GP (%)'
                : 'Sales Channels & ค่า GP เดลิเวอรี (Owner-Defined GP%)'}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            {/* GrabFood GP */}
            <div className="p-4 bg-black/30 rounded-2xl border border-emerald-500/20">
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-bold text-emerald-400">
                  GrabFood GP %
                </label>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-900 font-bold">
                  {lang === 'en' ? 'Active' : 'เปิดใช้งาน'}
                </span>
              </div>
              <div className="relative">
                <NumericInput
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  required
                  value={localSettings.grabFoodCommissionPercent ?? 30}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value) || 0;
                    const updatedChannels = (localSettings.channels || []).map((c) =>
                      c.channelId === 'grab' ? { ...c, commissionPercent: val } : c
                    );
                    setLocalSettings({
                      ...localSettings,
                      grabFoodCommissionPercent: val,
                      channels: updatedChannels,
                    });
                  }}
                  className="w-full p-2.5 bg-black/60 border border-emerald-500/40 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-emerald-400"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 font-bold">
                  %
                </span>
              </div>
              <span className="text-[11px] text-white/40 mt-1.5 block">
                {lang === 'en'
                  ? `Auto delivery multiplier from Takeaway: x${deriveGpMultiplierFromSettings(localSettings, 'grab')}`
                  : `ตัวคูณราคาอัตโนมัติ (จากราคาใส่กล่อง): x${deriveGpMultiplierFromSettings(localSettings, 'grab')}`}
              </span>
            </div>

            {/* LINE MAN GP */}
            <div className="p-4 bg-black/30 rounded-2xl border border-green-500/20">
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-bold text-green-400">
                  LINE MAN GP %
                </label>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-green-500/20 text-green-950 font-bold">
                  {lang === 'en' ? 'Active' : 'เปิดใช้งาน'}
                </span>
              </div>
              <div className="relative">
                <NumericInput
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  required
                  value={localSettings.lineManCommissionPercent ?? 25}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value) || 0;
                    const updatedChannels = (localSettings.channels || []).map((c) =>
                      c.channelId === 'lineman' ? { ...c, commissionPercent: val } : c
                    );
                    setLocalSettings({
                      ...localSettings,
                      lineManCommissionPercent: val,
                      channels: updatedChannels,
                    });
                  }}
                  className="w-full p-2.5 bg-black/60 border border-green-500/40 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-green-400"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 font-bold">
                  %
                </span>
              </div>
              <span className="text-[11px] text-white/40 mt-1.5 block">
                {lang === 'en'
                  ? `Auto delivery multiplier from Takeaway: x${deriveGpMultiplierFromSettings(localSettings, 'lineman')}`
                  : `ตัวคูณราคาอัตโนมัติ (จากราคาใส่กล่อง): x${deriveGpMultiplierFromSettings(localSettings, 'lineman')}`}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 text-xs">
            <label className="flex items-start gap-2.5 p-3.5 bg-black/30 rounded-2xl border border-white/10 cursor-pointer">
              <input
                type="checkbox"
                checked={localSettings.commissionVatAsCost ?? localSettings.grabFoodCommissionHasVat ?? true}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setLocalSettings({
                    ...localSettings,
                    commissionVatAsCost: checked,
                    grabFoodCommissionHasVat: checked,
                    lineManCommissionHasVat: checked,
                  });
                }}
                className="mt-0.5 w-4 h-4 accent-[#F27D26] rounded"
              />
              <div>
                <span className="font-bold text-white block">
                  {lang === 'en'
                    ? `Include ${localSettings.vatRatePercent ?? 7}% VAT on delivery GP as cost`
                    : `รวม VAT ${localSettings.vatRatePercent ?? 7}% บนค่า GP เดลิเวอรีเป็นต้นทุน`}
                </span>
                <span className="text-[10px] text-white/50 block mt-0.5">
                  {lang === 'en'
                    ? `e.g. 30% GP becomes ${((localSettings.grabFoodCommissionPercent ?? 30) * (1 + (localSettings.vatRatePercent ?? 7) / 100)).toFixed(1)}% effective GP in pricing & P&L`
                    : `เช่น GP 30% จะคิดเป็น Effective GP ${((localSettings.grabFoodCommissionPercent ?? 30) * (1 + (localSettings.vatRatePercent ?? 7) / 100)).toFixed(1)}% ในราคาแนะนำและ P&L`}
                </span>
              </div>
            </label>

            <div className="p-3.5 bg-black/30 rounded-2xl border border-white/10">
              <label className="block font-bold text-white/80 mb-1.5">
                {lang === 'en'
                  ? 'Suggested Price Rounding Step'
                  : 'การปัดเศษราคาขายแนะนำ (Price Rounding Step)'}
              </label>
              <select
                value={localSettings.priceRounding ?? 1}
                onChange={(e) => {
                  const val = Number(e.target.value) as 1 | 5 | 10;
                  setLocalSettings({ ...localSettings, priceRounding: val });
                }}
                className="w-full p-2 bg-black/60 border border-white/15 rounded-xl font-bold text-white cursor-pointer"
              >
                <option value={1} className="bg-[#1a1a1a]">
                  {lang === 'en' ? 'Round up to 1 THB (e.g. 148)' : 'ปัดขึ้นเป็น 1 บาท (เช่น 148)'}
                </option>
                <option value={5} className="bg-[#1a1a1a]">
                  {lang === 'en' ? 'Round up to 5 THB (e.g. 150)' : 'ปัดขึ้นเป็น 5 บาท (เช่น 150)'}
                </option>
                <option value={10} className="bg-[#1a1a1a]">
                  {lang === 'en' ? 'Round up to 10 THB (e.g. 150)' : 'ปัดขึ้นเป็น 10 บาท (เช่น 150)'}
                </option>
              </select>
            </div>
          </div>
        </div>

        {/* Central Recipe Defaults */}
        <div className="bg-white/5 backdrop-blur-xl p-6 rounded-3xl border border-white/10 shadow-xl space-y-4">
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <Sparkles className="w-5 h-5 text-[#F27D26]" />
            <div>
              <h2 className="text-base font-bold text-white">
                {lang === 'en'
                  ? 'Central Recipe Default Settings'
                  : 'ค่าเริ่มต้นระบบสูตรอาหารกลาง (Central Recipe Defaults)'}
              </h2>
              <p className="text-[11px] text-white/50">
                {lang === 'en'
                  ? 'Defaults for new recipes (overhead % by type, estimated price margin/rounding, and menu sale target food cost).'
                  : 'กำหนดค่าเริ่มต้นเมื่อสร้างสูตรใหม่ แยกตามประเภทสูตร (สามารถปรับแก้รายสูตรได้ภายหลัง)'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Sauce Overhead %' : 'โสหุ้ยเริ่มต้น: ซอสหลัก (%)'}
              </label>
              <NumericInput
                type="number"
                step="any"
                min="0"
                value={localSettings.centralRecipeDefaults?.sauceOverheadPercent ?? 30}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      sauceOverheadPercent: Math.max(0, val),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Prep Overhead %' : 'โสหุ้ยเริ่มต้น: เตรียม (%)'}
              </label>
              <NumericInput
                type="number"
                step="any"
                min="0"
                value={localSettings.centralRecipeDefaults?.prepOverheadPercent ?? 30}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      prepOverheadPercent: Math.max(0, val),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Menu Overhead %' : 'โสหุ้ยเริ่มต้น: เมนูขาย (%)'}
              </label>
              <NumericInput
                type="number"
                step="any"
                min="0"
                value={localSettings.centralRecipeDefaults?.menuOverheadPercent ?? 0}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      menuOverheadPercent: Math.max(0, val),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Estimated Margin % (Sauce/Prep)' : 'มาร์จิ้น "โดยประมาณ" (%)'}
              </label>
              <NumericInput
                type="number"
                step="any"
                min="0"
                value={localSettings.centralRecipeDefaults?.approxMarginPercent ?? 30}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      approxMarginPercent: Math.max(0, val),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Estimated Rounding Unit (THB)' : 'หน่วยปัด "โดยประมาณ" (บาท)'}
              </label>
              <NumericInput
                type="number"
                step="1"
                min="1"
                value={localSettings.centralRecipeDefaults?.approxRoundingStep ?? 10}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      approxRoundingStep: Math.max(1, val || 10),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Menu Target Food Cost %' : 'เป้า Food Cost เมนูขาย (%)'}
              </label>
              <NumericInput
                type="number"
                step="any"
                min="1"
                max="100"
                value={localSettings.centralRecipeDefaults?.menuTargetFoodCostPercent ?? 35}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      menuTargetFoodCostPercent: Math.max(1, val || 35),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>

            <div>
              <label className="block font-bold text-white/80 mb-1">
                {lang === 'en' ? 'Suggested Price Rounding Unit (THB)' : 'หน่วยปัดราคาขายแนะนำ (บาท)'}
              </label>
              <NumericInput
                type="number"
                step="1"
                min="1"
                value={localSettings.centralRecipeDefaults?.menuPriceRoundingStep ?? 5}
                onValueChange={(val) =>
                  setLocalSettings({
                    ...localSettings,
                    centralRecipeDefaults: {
                      ...localSettings.centralRecipeDefaults,
                      menuPriceRoundingStep: Math.max(1, val || 5),
                    },
                  })
                }
                className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl font-mono font-bold text-white focus:outline-none focus:border-[#F27D26]"
              />
            </div>
          </div>
        </div>

        {/* Roles & Permissions */}
        <div className="bg-white/5 backdrop-blur-xl p-6 rounded-3xl border border-white/10 shadow-xl space-y-4">
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <ShieldCheck className="w-5 h-5 text-[#F27D26]" />
            <h2 className="text-base font-bold text-white">
              {lang === 'en'
                ? 'Role-Based Access Control'
                : 'สิทธิ์การใช้งาน (Role-Based Access Control)'}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div
              onClick={() => setLocalSettings({ ...localSettings, userRole: 'OWNER' })}
              className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                localSettings.userRole === 'OWNER'
                  ? 'bg-[#F27D26]/20 border-[#F27D26] shadow-md shadow-[#F27D26]/10'
                  : 'bg-white/5 border-white/10 hover:border-white/20'
              }`}
            >
              <div className="font-bold text-white text-sm">
                {lang === 'en' ? 'OWNER' : 'OWNER (เจ้าของร้าน)'}
              </div>
              <p className="text-[11px] text-white/60 mt-1">
                {lang === 'en'
                  ? 'Full access: View P&L, edit recipes, set prices, reset data & manage users.'
                  : 'เข้าถึงได้ทุกส่วน: ดูงบ P&L, แก้ไขสูตรอาหาร, ปรับราคาขาย, ลบ/รีเซ็ตข้อมูล, จัดการผู้ใช้'}
              </p>
            </div>

            <div
              onClick={() => setLocalSettings({ ...localSettings, userRole: 'MANAGER' })}
              className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                localSettings.userRole === 'MANAGER'
                  ? 'bg-[#F27D26]/20 border-[#F27D26] shadow-md shadow-[#F27D26]/10'
                  : 'bg-white/5 border-white/10 hover:border-white/20'
              }`}
            >
              <div className="font-bold text-white text-sm">
                {lang === 'en' ? 'MANAGER' : 'MANAGER (ผู้จัดการ)'}
              </div>
              <p className="text-[11px] text-white/60 mt-1">
                {lang === 'en'
                  ? 'Manage ingredients, inspect plate costs, and record operating expenses.'
                  : 'จัดการวัตถุดิบ, ดูต้นทุนต่อจาน และบันทึกค่าใช้จ่ายร้าน'}
              </p>
            </div>

            <div
              onClick={() => setLocalSettings({ ...localSettings, userRole: 'STAFF' })}
              className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                localSettings.userRole === 'STAFF'
                  ? 'bg-[#F27D26]/20 border-[#F27D26] shadow-md shadow-[#F27D26]/10'
                  : 'bg-white/5 border-white/10 hover:border-white/20'
              }`}
            >
              <div className="font-bold text-white text-sm">
                {lang === 'en' ? 'STAFF' : 'STAFF (พนักงานหน้าร้าน)'}
              </div>
              <p className="text-[11px] text-white/60 mt-1">
                {lang === 'en'
                  ? 'Record front-of-house sales and check standardized recipes.'
                  : 'บันทึกยอดขายหน้าร้าน และตรวจดูสูตรตวงชั่งตามมาตรฐาน'}
              </p>
            </div>
          </div>
        </div>

        {/* Mobile & Tablet App Installation & Custom Icon */}
        <div className="bg-white/5 backdrop-blur-xl p-6 rounded-3xl border border-white/10 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3 flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#F27D26] text-white flex items-center justify-center font-bold shadow-xs">
                <Smartphone className="w-4 h-4" />
              </div>
              <h2 className="text-base font-bold text-white">
                {lang === 'en'
                  ? 'Mobile PWA & App Icon'
                  : 'แอปมือถือ & แท็บเล็ต และไอคอนแอป (Mobile PWA & App Icon)'}
              </h2>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between p-4 rounded-2xl bg-white/5 border border-white/10 gap-4">
            <div className="flex items-center gap-3">
              <img
                src={AppIconService.getCurrentIcon()}
                alt={lang === 'en' ? 'Current App Icon' : 'ไอคอนแอปปัจจุบัน'}
                className="w-14 h-14 rounded-2xl shadow-lg ring-2 ring-[#F27D26]/40 object-cover bg-white shrink-0"
              />
              <div>
                <div className="text-xs font-bold text-white">
                  {lang === 'en' ? 'Active App Icon' : 'รูปไอคอนแอปปัจจุบัน (Active Icon)'}
                </div>
                <div className="text-[11px] text-white/60 mt-0.5">
                  {lang === 'en'
                    ? 'Displayed on browser tabs and mobile/tablet Home Screens'
                    : 'ไอคอนที่แสดงบนแท็บเบราว์เซอร์ และหน้าจอโฮมเมื่อติดตั้งลงบนมือถือ/แท็บเล็ต'}
                </div>
              </div>
            </div>

            {onOpenIconModal && (
              <button
                type="button"
                onClick={onOpenIconModal}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold border border-white/20 transition-all flex items-center gap-2 cursor-pointer shrink-0 shadow-xs"
              >
                <ImageIcon className="w-4 h-4 text-[#F27D26]" />
                <span>{lang === 'en' ? 'Customize App Icon...' : 'เปลี่ยนรูปไอคอนแอป...'}</span>
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
};
