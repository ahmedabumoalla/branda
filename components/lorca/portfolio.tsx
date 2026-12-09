import Image from "next/image";
import Link from "next/link";
import { ArrowDownLeft, ArrowLeft, ArrowUpLeft, ExternalLink } from "lucide-react";
import { lorcaPortfolioUrl } from "@/lib/lorca/profile";
import { getLorcaServices } from "@/lib/lorca/services";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { lorcaWorks, type LorcaWork } from "@/lib/lorca/works";
import { LorcaRequestForm } from "./request-form";
import { BrandLoyaltyEntry } from "@/components/menu/brand-loyalty-entry";
import s from "./portfolio.module.css";

type RequestKind = "booking" | "consultation";
type Branch = string | null | undefined;
function SiteNav({ branch, showServices }: { branch: Branch; showServices: boolean }) {
  const home = lorcaPortfolioUrl({ branch });
  return <header className={s.header}>
    <Link href={home} className={s.brand} aria-label="لوركا · الرئيسية">
      <Image unoptimized src="/lorca/wordmark.webp" width={434} height={130} alt="لوركا" />
    </Link>
    <nav className={s.nav} aria-label="تصفح لوركا">
      <Link href={lorcaPortfolioUrl({ branch, section: "works" })}>الأعمال</Link>
      {showServices && <Link href={lorcaPortfolioUrl({ branch, section: "services" })}>الخدمات</Link>}
      <Link href={lorcaPortfolioUrl({ branch, request: "consultation", section: "booking" })} className={s.navRequest}>طلب استشارة <ArrowUpLeft size={17} aria-hidden="true" /></Link>
    </nav>
  </header>;
}

function RequestLinks({ branch }: { branch: Branch }) {
  return <div className={s.actions}>
    <Link href={lorcaPortfolioUrl({ branch, request: "booking", section: "booking" })} className={s.solid}>طلب حجز <ArrowUpLeft size={19} aria-hidden="true" /></Link>
    <Link href={lorcaPortfolioUrl({ branch, request: "consultation", section: "booking" })} className={s.underlined}>طلب استشارة <ArrowUpLeft size={17} aria-hidden="true" /></Link>
  </div>;
}

function WorkMedia({ work, priority = false }: { work: LorcaWork; priority?: boolean }) {
  return <Image src={work.image} alt={work.alt} fill unoptimized sizes="(max-width: 760px) 100vw, 60vw" loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : undefined} />;
}

function WorkLink({ work, branch }: { work: LorcaWork; branch: Branch }) {
  return <Link href={lorcaPortfolioUrl({ branch, work: work.slug })} className={s.workLink}>
    <span className={s.workImage}><WorkMedia work={work} /></span>
    <span className={s.workCaption}><strong>{work.title}</strong><ArrowUpLeft size={22} aria-hidden="true" /></span>
  </Link>;
}

function SiteFooter({ branch }: { branch: Branch }) {
  return <footer className={s.footer}>
    <Image unoptimized src="/lorca/wordmark.webp" width={434} height={130} alt="لوركا" />
    <div><Link href={lorcaPortfolioUrl({ branch, section: "works" })}>معرض الأعمال</Link><Link href={lorcaPortfolioUrl({ branch, section: "booking" })}>الحجز والاستشارة</Link><a href="https://linktr.ee/lorcadecor71" target="_blank" rel="noopener noreferrer">روابط لوركا</a><a href="https://www.youtube.com/@lorcadecor" target="_blank" rel="noopener noreferrer">يوتيوب</a></div>
  </footer>;
}

export async function LorcaPortfolio({ menu, initialKind, selectedServiceId }: { menu: StandaloneMenu; initialKind?: RequestKind; selectedServiceId?: string }) {
  const branch = menu.branch?.slug;
  const services = await getLorcaServices(menu);
  const selectedService = services.find(service => service.id === selectedServiceId);
  const featured = lorcaWorks[0];
  return <main className={s.site} dir="rtl">
    <a href="#works" className={s.skip}>انتقل إلى الأعمال</a>
    <SiteNav branch={branch} showServices={services.length > 0} />
    <section className={s.hero} aria-labelledby="lorca-title">
      <div className={s.heroCopy}>
        <span className={s.place}>لوركا <i aria-hidden="true" /> العين، الإمارات</span>
        <h1 id="lorca-title">التشطيبات<br /><em>الديكورية</em></h1>
        <p>مايكروسمنت وتشطيبات داخلية واختيار الألوان والخامات</p>
        <RequestLinks branch={branch} />
      </div>
      {featured && <Link href={lorcaPortfolioUrl({ branch, work: featured.slug })} className={s.featured} aria-label={`شاهد العمل · ${featured.title}`}>
        <WorkMedia work={featured} priority />
        <span className={s.featureCaption}>{featured.title}<ArrowUpLeft size={18} aria-hidden="true" /></span>
      </Link>}
    </section>
    {menu.loyaltyEnabled && <BrandLoyaltyEntry
      id="loyalty"
      className={s.loyalty}
      slug={menu.slug}
      name="لوركا"
      logoUrl="/lorca/logo.webp"
      logoEmphasis
      titleOnly
      palette={{
        background: "#302b24", foreground: "#faf6ec",
        cardBackground: "#f4eee2", cardForeground: "#302b24", cardBack: "#8c7459",
        actionBackground: "#f4eee2", actionForeground: "#302b24",
      }}
    />}
    <section className={s.works} id="works" aria-labelledby="works-title">
      <div className={s.sectionHeading}><h2 id="works-title">معرض الأعمال</h2><ArrowDownLeft size={28} aria-hidden="true" /></div>
      <div className={s.workGrid}>{lorcaWorks.map(work => <WorkLink key={work.slug} work={work} branch={branch} />)}</div>
    </section>
    {services.length > 0 && <section className={s.services} id="services" aria-labelledby="services-title">
      <h2 id="services-title">خدمات لوركا</h2>
      <dl>{services.map(service => <div key={service.id}>
        <dt>{service.name}</dt><dd>{service.description}</dd>
        <dd><Link href={lorcaPortfolioUrl({ branch, request: "booking", service: service.id, section: "booking" })} aria-label={`طلب حجز · ${service.name}`}>طلب هذه الخدمة <ArrowUpLeft size={15} aria-hidden="true" /></Link></dd>
      </div>)}</dl>
    </section>}
    <section className={s.booking} id="booking" aria-labelledby="booking-title">
      <h2 id="booking-title">الحجز<br /><em>والاستشارة</em></h2>
      <LorcaRequestForm key={`${initialKind ?? "booking"}:${selectedService?.id ?? ""}`} initialKind={initialKind} branchSlug={branch} service={selectedService ? { id: selectedService.id, name: selectedService.name } : undefined} />
    </section>
    <SiteFooter branch={branch} />
  </main>;
}

export async function LorcaWorkDetail({ work, menu }: { work: LorcaWork; menu: StandaloneMenu }) {
  const branch = menu.branch?.slug;
  const gallery = [work.image, ...work.images];
  const services = await getLorcaServices(menu);
  return <main className={s.site} dir="rtl">
    <SiteNav branch={branch} showServices={services.length > 0} />
    <article className={s.detail}>
      <Link className={s.back} href={lorcaPortfolioUrl({ branch, section: "works" })}><ArrowLeft size={17} aria-hidden="true" /> معرض الأعمال</Link>
      <div className={s.detailIntro}><h1>{work.title}</h1>{work.description && <p>{work.description}</p>}</div>
      <div className={s.gallery}>{gallery.map((src, index) =>
        <Image key={src} unoptimized src={src} width={1280} height={960} loading={index ? "lazy" : "eager"} fetchPriority={index ? undefined : "high"} alt={index ? `${work.title} · صورة ${index + 1}` : work.alt} />
      )}</div>
      {work.sourceUrl && <a className={s.source} href={work.sourceUrl} target="_blank" rel="noopener noreferrer">شاهد فيديو المشروع <ExternalLink size={16} aria-hidden="true" /></a>}
      <RequestLinks branch={branch} />
    </article>
    <SiteFooter branch={branch} />
  </main>;
}
