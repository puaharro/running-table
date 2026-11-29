const districts = {
  中西區: "Central and Western District",
  灣仔區: "Wan Chai District",
  東區: "Eastern District",
  南區: "Southern District",
  油尖旺區: "Yau Tsim Mong District",
  深水埗區: "Sham Shui Po District",
  九龍城區: "Kowloon City District",
  黃大仙區: "Wong Tai Sin District",
  觀塘區: "Kwun Tong District",
  荃灣區: "Tsuen Wan District",
  屯門區: "Tuen Mun District",
  元朗區: "Yuen Long District",
  北區: "North District",
  大埔區: "Tai Po District",
  西貢區: "Sai Kung District",
  沙田區: "Sha Tin District",
  葵青區: "Kwai Tsing District",
  離島區: "Islands District",
};

// Older catalog entries use venue or neighbourhood names in the district field.
const districtByCatalogLocation: Readonly<Record<string, keyof typeof districts>> = {
  大嶼山: "離島區",
  "沙田／科學園": "沙田區",
  啟德: "九龍城區",
  香港科學園高錕會議中心廣場: "沙田區",
  大埔白石角海濱長廊: "大埔區",
  香港迪士尼樂園度假區: "離島區",
  沙田石門: "沙田區",
  大埔大美督直昇機停機坪: "大埔區",
  沙田運動場: "沙田區",
  香港科學園: "沙田區",
  上水彩園路: "北區",
  香港科學園高錕會議中心: "沙田區",
  將軍澳運動場: "西貢區",
  馬鞍山: "沙田區",
  烏溪沙青年新村: "沙田區",
  香港海洋公園: "南區",
  沙田: "沙田區",
  西九文化區: "油尖旺區",
};

export function calendarDistrictLabel(catalogDistrict: string, english: boolean) {
  if (catalogDistrict === "按組別起點") return english ? "Multiple districts" : "跨區賽事";
  const district = Object.hasOwn(districts, catalogDistrict)
    ? (catalogDistrict as keyof typeof districts)
    : Object.hasOwn(districtByCatalogLocation, catalogDistrict)
      ? districtByCatalogLocation[catalogDistrict]
      : undefined;
  if (!district) return english ? "District unverified" : "行政區待核實";
  return english ? districts[district] : district;
}
