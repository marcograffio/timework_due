export const COMPANY_CONTROL_CLASS =
  'w-full h-[44px] px-3 text-sm bg-white dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] rounded-lg text-[#2D251F] dark:text-[#F5F3EE] focus:outline-none focus:ring-2 focus:ring-[#D63F34]/20 focus:border-[#D63F34]';

export const COMPANY_LABEL_CLASS =
  'block text-xs font-medium text-[#2D251F] dark:text-[#F5F3EE] mb-1.5 leading-tight whitespace-nowrap truncate';

export interface CompanyAddressFieldsState {
  street: string;
  streetNumber: string;
  city: string;
  province: string;
  postalCode: string;
  phone: string;
  mobile: string;
  contactEmail: string;
  hasDifferentLegalAddress: boolean;
  legalStreet: string;
  legalStreetNumber: string;
  legalCity: string;
  legalProvince: string;
  legalPostalCode: string;
  legalPhone: string;
  legalMobile: string;
  legalContactEmail: string;
}

export function buildFormattedAddress(
  street: string,
  streetNumber: string,
  postalCode: string,
  city: string,
  province: string
): string {
  const streetPart = [street.trim(), streetNumber.trim()].filter(Boolean).join(' ');
  const cityPart = [
    postalCode.trim(),
    city.trim(),
    province.trim() ? `(${province.trim().toUpperCase()})` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return [streetPart, cityPart].filter(Boolean).join(', ').slice(0, 200);
}

interface CompanyAddressAndContactsFieldsProps<T extends CompanyAddressFieldsState> {
  value: T;
  onChange: (next: T) => void;
}

export function CompanyAddressAndContactsFields<T extends CompanyAddressFieldsState>({
  value,
  onChange,
}: CompanyAddressAndContactsFieldsProps<T>) {
  return (
    <>
      {/* Sede Operativa (+ Legale se uguale) */}
      <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
            {value.hasDifferentLegalAddress
              ? 'Sede Operativa e Contatti'
              : 'Sede Operativa / Legale e Contatti'}
          </h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-9">
            <label className={COMPANY_LABEL_CLASS}>Indirizzo (Via / Piazza)</label>
            <input
              type="text"
              maxLength={120}
              value={value.street}
              onChange={(e) => onChange({ ...value, street: e.target.value })}
              placeholder="Es. Via Roma"
              className={COMPANY_CONTROL_CLASS}
            />
          </div>
          <div className="sm:col-span-3">
            <label className={COMPANY_LABEL_CLASS}>Numero Civico</label>
            <input
              type="text"
              maxLength={20}
              value={value.streetNumber}
              onChange={(e) => onChange({ ...value, streetNumber: e.target.value })}
              placeholder="Es. 54"
              className={COMPANY_CONTROL_CLASS}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-6">
            <label className={COMPANY_LABEL_CLASS}>Città</label>
            <input
              type="text"
              maxLength={80}
              value={value.city}
              onChange={(e) => onChange({ ...value, city: e.target.value })}
              placeholder="Es. Imola"
              className={COMPANY_CONTROL_CLASS}
            />
          </div>
          <div className="sm:col-span-3">
            <label className={COMPANY_LABEL_CLASS}>Provincia</label>
            <input
              type="text"
              maxLength={10}
              value={value.province}
              onChange={(e) =>
                onChange({ ...value, province: e.target.value.toUpperCase() })
              }
              placeholder="Es. BO"
              className={`${COMPANY_CONTROL_CLASS} uppercase font-mono`}
            />
          </div>
          <div className="sm:col-span-3">
            <label className={COMPANY_LABEL_CLASS}>CAP</label>
            <input
              type="text"
              maxLength={16}
              value={value.postalCode}
              onChange={(e) => onChange({ ...value, postalCode: e.target.value })}
              placeholder="Es. 40026"
              className={`${COMPANY_CONTROL_CLASS} font-mono`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className={COMPANY_LABEL_CLASS}>Numero Telefono</label>
            <input
              type="tel"
              maxLength={40}
              value={value.phone}
              onChange={(e) => onChange({ ...value, phone: e.target.value })}
              placeholder="Es. 0542 123456"
              className={COMPANY_CONTROL_CLASS}
            />
          </div>
          <div>
            <label className={COMPANY_LABEL_CLASS}>Numero Cellulare</label>
            <input
              type="tel"
              maxLength={40}
              value={value.mobile}
              onChange={(e) => onChange({ ...value, mobile: e.target.value })}
              placeholder="Es. 333 1234567"
              className={COMPANY_CONTROL_CLASS}
            />
          </div>
          <div>
            <label className={COMPANY_LABEL_CLASS}>Email Contatto Generico</label>
            <input
              type="email"
              maxLength={150}
              value={value.contactEmail}
              onChange={(e) => onChange({ ...value, contactEmail: e.target.value })}
              placeholder="Es. info@azienda.it"
              className={COMPANY_CONTROL_CLASS}
            />
          </div>
        </div>

        {/* Flag Sede Legale Diversa */}
        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F7F7F5] dark:bg-[#26221E] border border-[#E4E2DD] dark:border-[#332D27] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={value.hasDifferentLegalAddress}
            onChange={(e) =>
              onChange({
                ...value,
                hasDifferentLegalAddress: e.target.checked,
              })
            }
            className="mt-0.5 w-4 h-4 rounded border-[#E4E2DD] text-[#D63F34] focus:ring-[#D63F34] shrink-0"
          />
          <div>
            <span className="block text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
              Sede Legale diversa dalla Sede Operativa
            </span>
            <span className="block text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
              Attiva questa spunta per inserire separatamente indirizzo e recapiti della Sede Legale.
            </span>
          </div>
        </label>
      </div>

      {/* Sede Legale Separata (visibile solo se flaggata) */}
      {value.hasDifferentLegalAddress && (
        <div className="pt-4 border-t border-[#EFEFED] dark:border-[#332D27] space-y-3.5">
          <h4 className="text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE]">
            Sede Legale e Recapiti Legali
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-9">
              <label className={COMPANY_LABEL_CLASS}>Indirizzo Sede Legale</label>
              <input
                type="text"
                maxLength={120}
                value={value.legalStreet}
                onChange={(e) => onChange({ ...value, legalStreet: e.target.value })}
                placeholder="Es. Piazza Duomo"
                className={COMPANY_CONTROL_CLASS}
              />
            </div>
            <div className="sm:col-span-3">
              <label className={COMPANY_LABEL_CLASS}>Numero Civico</label>
              <input
                type="text"
                maxLength={20}
                value={value.legalStreetNumber}
                onChange={(e) =>
                  onChange({ ...value, legalStreetNumber: e.target.value })
                }
                placeholder="Es. 10"
                className={COMPANY_CONTROL_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-6">
              <label className={COMPANY_LABEL_CLASS}>Città Sede Legale</label>
              <input
                type="text"
                maxLength={80}
                value={value.legalCity}
                onChange={(e) => onChange({ ...value, legalCity: e.target.value })}
                placeholder="Es. Milano"
                className={COMPANY_CONTROL_CLASS}
              />
            </div>
            <div className="sm:col-span-3">
              <label className={COMPANY_LABEL_CLASS}>Provincia</label>
              <input
                type="text"
                maxLength={10}
                value={value.legalProvince}
                onChange={(e) =>
                  onChange({
                    ...value,
                    legalProvince: e.target.value.toUpperCase(),
                  })
                }
                placeholder="Es. MI"
                className={`${COMPANY_CONTROL_CLASS} uppercase font-mono`}
              />
            </div>
            <div className="sm:col-span-3">
              <label className={COMPANY_LABEL_CLASS}>CAP</label>
              <input
                type="text"
                maxLength={16}
                value={value.legalPostalCode}
                onChange={(e) =>
                  onChange({ ...value, legalPostalCode: e.target.value })
                }
                placeholder="Es. 20121"
                className={`${COMPANY_CONTROL_CLASS} font-mono`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className={COMPANY_LABEL_CLASS}>Numero Telefono</label>
              <input
                type="tel"
                maxLength={40}
                value={value.legalPhone}
                onChange={(e) => onChange({ ...value, legalPhone: e.target.value })}
                placeholder="Es. 02 123456"
                className={COMPANY_CONTROL_CLASS}
              />
            </div>
            <div>
              <label className={COMPANY_LABEL_CLASS}>Numero Cellulare</label>
              <input
                type="tel"
                maxLength={40}
                value={value.legalMobile}
                onChange={(e) => onChange({ ...value, legalMobile: e.target.value })}
                placeholder="Es. 333 9876543"
                className={COMPANY_CONTROL_CLASS}
              />
            </div>
            <div>
              <label className={COMPANY_LABEL_CLASS}>Email Contatto Generico</label>
              <input
                type="email"
                maxLength={150}
                value={value.legalContactEmail}
                onChange={(e) =>
                  onChange({ ...value, legalContactEmail: e.target.value })
                }
                placeholder="Es. legale@azienda.it"
                className={COMPANY_CONTROL_CLASS}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
