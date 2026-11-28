"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { BRAND_COUNTRIES, getBrandCountry, type BrandPhoneCountry } from "@/lib/auth/brand-phone";
import { normalizeInputDigits } from "@/lib/auth/input-digits";
import s from "./brand-onboarding.module.css";

function searchable(text: string) {
  return normalizeInputDigits(text).normalize("NFKD").replace(/\p{M}|ـ/gu, "")
    .toLowerCase().replace(/ى/g, "ي").replace(/ة/g, "ه").trim();
}

const englishNames = new Intl.DisplayNames(["en"], { type: "region" });
const aliases: Partial<Record<BrandPhoneCountry, string>> = { US: "أمريكا USA", GB: "بريطانيا UK" };
const options = BRAND_COUNTRIES.map(country => ({
  ...country,
  search: searchable([country.name, englishNames.of(country.code), country.code, aliases[country.code]].join(" ")),
}));

function matches(query: string) {
  const term = searchable(query);
  if (!term) return options;
  if (/^(?:\+|00)?\d+$/.test(term)) {
    const prefix = term.replace(/^(?:\+|00)/, "");
    return options.filter(country => country.callingCode.startsWith(prefix));
  }
  return options.filter(country => country.search.includes(term));
}

export function AccountCountryPicker({ value, onChange }: {
  value: BrandPhoneCountry;
  onChange: (code: BrandPhoneCountry) => void;
}) {
  const id = useId();
  const listId = id + "-countries";
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const selected = getBrandCountry(value);
  const results = open ? matches(query) : [];
  const active = results[index];

  useEffect(() => {
    if (open && list.current) {
      const chosen = list.current.querySelector<HTMLElement>('[aria-selected="true"]');
      list.current.scrollTop = chosen?.offsetTop ?? 0;
    }
  }, [open, value]);

  function start() {
    setQuery(""); setIndex(Math.max(0, options.findIndex(country => country.code === value))); setOpen(true);
  }
  function choose(code: BrandPhoneCountry) {
    onChange(code); setOpen(false);
  }
  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault(); event.stopPropagation(); setOpen(false);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!open) start();
      else if (active) choose(active.code);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { start(); return; }
      const next = Math.max(0, Math.min(results.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
      setIndex(next);
      list.current?.children[next]?.scrollIntoView({ block: "nearest" });
    }
  }

  return <div className={s.countryPicker}>
    <label className={s.fieldTitle} htmlFor={id}>دولة الحساب</label>
    <div className={s.countryInput}>
      <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open}
        aria-controls={open ? listId : undefined} aria-activedescendant={active ? id + "-" + active.code : undefined}
        value={open ? query : selected.name + " (+" + selected.callingCode + ")"}
        placeholder="ابحث باسم الدولة أو مفتاح الاتصال" autoComplete="off" spellCheck={false}
        onFocus={start} onClick={() => { if (!open) start(); }} onBlur={() => setOpen(false)}
        onChange={event => { setOpen(true); setQuery(event.target.value); setIndex(0); if (list.current) list.current.scrollTop = 0; }}
        onKeyDown={navigate} />
      <ChevronDown size={15} aria-hidden="true" />
    </div>
    {open && <>
      <ul ref={list} id={listId} role="listbox" aria-label="الدول" className={s.countryOptions}>
        {results.map(country => <li id={id + "-" + country.code} key={country.code} role="option"
          aria-selected={country.code === value} data-active={country.code === active?.code || undefined}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(country.code)}>
          <span>{country.name}</span><bdi dir="ltr">+{country.callingCode}</bdi>
        </li>)}
      </ul>
      {!results.length && <p className={s.countryEmpty} role="status">لا توجد دولة مطابقة</p>}
    </>}
  </div>;
}
