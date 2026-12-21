/* iCase CRM v3 · Zod-схема валидации продажи / кассового чека перед отправкой на сервер */
"use strict";
(function(){
const root=typeof globalThis!=="undefined"?globalThis:typeof window!=="undefined"?window:this;
const ZodLib=root&&root.Zod?root.Zod:(root&&typeof root.require==="function"?root.require("../lib/zod.min.js"):null);
if(!ZodLib||!ZodLib.z)return;
const {z}=ZodLib;

const ALLOWED_PAYMENT_METHODS=["cash","card","sbp","transfer","debt"];
const IMEI_RE=/^\d{15}$/;
const SERIAL_RE=/^[A-Za-z0-9._/-]{3,40}$/;
const TRADEIN_SERIAL_RE=/^[A-Za-z0-9]{8,14}$/;

function roundKopeks(value){
  return Math.round(Number(value)*100);
}
function isKopekAmount(value){
  return Number.isFinite(value)&&Math.abs(value*100-Math.round(value*100))<1e-6;
}
function isValidLuhn(imei){
  const s=String(imei||"").trim();
  if(!IMEI_RE.test(s))return false;
  let sum=0;
  for(let i=0;i<15;i++){
    let d=Number(s[14-i]);
    if(i%2===1){
      d*=2;
      if(d>9)d-=9;
    }
    sum+=d;
  }
  return sum%10===0;
}

const NonEmptyId=label=>z.string({
  required_error:`Не указан обязательный идентификатор (${label})`,
  invalid_type_error:`Некорректный идентификатор (${label})`
}).trim().min(1,`Не указан обязательный идентификатор (${label})`);

const CoercedPositiveMoney=label=>z.coerce.number({
  required_error:`Укажите сумму (${label})`,
  invalid_type_error:`Поле «${label}» должно быть числом`
}).finite(`Поле «${label}» должно быть конечным числом`)
  .gt(0,`${label} должна быть больше 0`)
  .refine(isKopekAmount,`${label}: допускается не более 2 знаков после запятой`);

const CoercedNonNegativeMoney=label=>z.coerce.number({
  invalid_type_error:`Поле «${label}» должно быть числом`
}).finite(`Поле «${label}» должно быть конечным числом`)
  .min(0,`${label} не может быть отрицательной`)
  .refine(isKopekAmount,`${label}: допускается не более 2 знаков после запятой`);

const SalePaymentSchema=z.object({
  method:z.enum(ALLOWED_PAYMENT_METHODS,{
    errorMap:()=>({message:"Недопустимый способ оплаты чека"})
  }),
  amount:CoercedPositiveMoney("Сумма платежа")
});

const SaleItemMetaSchema=z.object({
  trackSerial:z.boolean().optional(),
  imeiRequired:z.boolean().optional(),
  imei:z.string().trim().nullable().optional(),
  serialNo:z.string().trim().nullable().optional(),
  itemName:z.string().trim().optional()
}).optional();

const CatalogSaleItemSchema=z.object({
  product_id:NonEmptyId("товар"),
  unit_id:z.string().trim().min(1).nullable().optional().default(null),
  qty:z.coerce.number({invalid_type_error:"Количество товара должно быть числом"})
    .int("Количество товара должно быть целым числом")
    .gt(0,"Количество товара должно быть больше 0"),
  price:CoercedPositiveMoney("Цена товара"),
  discount:CoercedNonNegativeMoney("Скидка на позицию").default(0),
  _meta:SaleItemMetaSchema
});

const CustomSaleItemSchema=z.object({
  product_id:z.null(),
  name:z.string({required_error:"Укажите название свободной позиции"}).trim().min(1,"Укажите название свободной позиции"),
  kind:z.enum(["goods","service"],{errorMap:()=>({message:"Некорректный тип позиции (товар / услуга)"})}),
  serial:z.string().trim().nullable().optional().default(null),
  qty:z.coerce.number({invalid_type_error:"Количество должно быть числом"})
    .int("Количество должно быть целым числом")
    .gt(0,"Количество должно быть больше 0"),
  price:CoercedPositiveMoney("Цена позиции"),
  discount:CoercedNonNegativeMoney("Скидка на позицию").default(0),
  cost:CoercedNonNegativeMoney("Себестоимость позиции").default(0),
  warranty:z.coerce.number({invalid_type_error:"Гарантия должна быть числом"})
    .int("Срок гарантии должен быть целым числом")
    .min(0,"Срок гарантии не может быть отрицательным")
    .default(0),
  _meta:SaleItemMetaSchema
});

const SaleItemSchema=z.union([CatalogSaleItemSchema,CustomSaleItemSchema]).superRefine((item,ctx)=>{
  const label=item._meta?.itemName||item.name||"позиции";
  const lineGross=roundKopeks(item.price)*item.qty;
  const lineDisc=roundKopeks(item.discount);
  if(lineDisc>lineGross){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["discount"],
      message:`Скидка по «${label}» не может превышать стоимость позиции`
    });
  }
  if(item.product_id!==null){
    const meta=item._meta||{};
    if(meta.trackSerial){
      if(!item.unit_id){
        ctx.addIssue({
          code:z.ZodIssueCode.custom,
          path:["unit_id"],
          message:`Выберите конкретный экземпляр (IMEI / S/N) для «${label}»`
        });
      }
      if(item.qty!==1){
        ctx.addIssue({
          code:z.ZodIssueCode.custom,
          path:["qty"],
          message:`Серийное устройство «${label}» продаётся поштучно (1 шт. в строке)`
        });
      }
    }
    const imeiVal=meta.imei?String(meta.imei).trim():"";
    const snVal=meta.serialNo?String(meta.serialNo).trim():"";
    if(meta.imeiRequired&&!imeiVal&&!snVal){
      ctx.addIssue({
        code:z.ZodIssueCode.custom,
        path:["unit_id"],
        message:`Для устройства «${label}» обязателен IMEI или серийный номер`
      });
    }
    if(imeiVal&&!IMEI_RE.test(imeiVal)){
      ctx.addIssue({
        code:z.ZodIssueCode.custom,
        path:["unit_id"],
        message:`Некорректный формат IMEI (${imeiVal}) у «${label}» — требуется 15 цифр`
      });
    }
  }else if(item.serial){
    const s=String(item.serial).trim();
    if(s){
      const digitsOnly=/^\d+$/.test(s);
      if(digitsOnly&&!IMEI_RE.test(s)){
        ctx.addIssue({
          code:z.ZodIssueCode.custom,
          path:["serial"],
          message:`IMEI позиции «${label}» должен состоять ровно из 15 цифр`
        });
      }else if(!digitsOnly&&!SERIAL_RE.test(s)){
        ctx.addIssue({
          code:z.ZodIssueCode.custom,
          path:["serial"],
          message:`Некорректный серийный номер позиции «${label}»`
        });
      }
    }
  }
});

const SaleArgsSchema=z.object({
  p_wh:NonEmptyId("склад"),
  p_customer:z.string().trim().min(1).nullable().optional().default(null),
  p_items:z.array(SaleItemSchema).min(1,"Чек пуст: добавьте хотя бы один товар"),
  p_payments:z.array(SalePaymentSchema),
  p_discount:CoercedNonNegativeMoney("Скидка на чек").default(0),
  p_tradein_device:z.string().trim().nullable().optional().default(null),
  p_tradein_amount:CoercedNonNegativeMoney("Зачёт Trade-In").default(0),
  p_tradein_imei:z.string().trim().nullable().optional().default(null),
  p_due:z.string().trim().nullable().optional()
});

const SaleSchema=z.object({
  p_request:NonEmptyId("код запроса чека"),
  p_point:NonEmptyId("торговая точка"),
  p_operator:NonEmptyId("кассир"),
  p_shift:z.string().trim().min(1).nullable().optional().default(null),
  require_shift:z.boolean().optional().default(false),
  p_bonus:CoercedNonNegativeMoney("Бонусы").default(0),
  p:SaleArgsSchema
}).superRefine((sale,ctx)=>{
  if(sale.require_shift&&!sale.p_shift){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p_shift"],
      message:"Для проведения продажи нужна открытая кассовая смена"
    });
  }
  const inner=sale.p;
  const itemsNetCents=inner.p_items.reduce((acc,item)=>acc+roundKopeks(item.price)*item.qty-roundKopeks(item.discount),0);
  const receiptDiscCents=roundKopeks(inner.p_discount);
  if(receiptDiscCents>itemsNetCents){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p","p_discount"],
      message:"Скидка на чек не может превышать итоговую стоимость товаров"
    });
  }
  const afterDiscCents=Math.max(0,itemsNetCents-receiptDiscCents);
  const tiCents=roundKopeks(inner.p_tradein_amount);
  const tiDev=inner.p_tradein_device?String(inner.p_tradein_device).trim():"";
  const tiImei=inner.p_tradein_imei?String(inner.p_tradein_imei).trim():"";

  if(tiDev&&tiCents<=0){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p","p_tradein_amount"],
      message:"Укажите сумму зачёта Trade-In больше 0"
    });
  }
  if((tiCents>0||tiImei)&&!tiDev){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p","p_tradein_device"],
      message:"Укажите модель устройства, принимаемого по Trade-In"
    });
  }
  if(tiImei){
    if(/^\d+$/.test(tiImei)){
      if(!IMEI_RE.test(tiImei)){
        ctx.addIssue({
          code:z.ZodIssueCode.custom,
          path:["p","p_tradein_imei"],
          message:"IMEI устройства Trade-In должен содержать ровно 15 цифр"
        });
      }else if(!isValidLuhn(tiImei)){
        ctx.addIssue({
          code:z.ZodIssueCode.custom,
          path:["p","p_tradein_imei"],
          message:"IMEI Trade-In не прошёл проверку контрольной цифры (Luhn)"
        });
      }
    }else if(!TRADEIN_SERIAL_RE.test(tiImei)){
      ctx.addIssue({
        code:z.ZodIssueCode.custom,
        path:["p","p_tradein_imei"],
        message:"Серийный номер Trade-In должен содержать 8–14 латинских букв и цифр"
      });
    }
  }
  if(tiCents>afterDiscCents){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p","p_tradein_amount"],
      message:"Сумма зачёта Trade-In не может превышать итоговую сумму покупки"
    });
  }

  const payableCents=Math.max(0,afterDiscCents-tiCents);
  const bonusCents=roundKopeks(sale.p_bonus);
  if(bonusCents>payableCents){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p_bonus"],
      message:"Сумма списываемых бонусов не может превышать итог к оплате"
    });
  }
  const expectedPayCents=payableCents-bonusCents;
  const paidCents=inner.p_payments.reduce((acc,pay)=>acc+roundKopeks(pay.amount),0);
  if(expectedPayCents>0&&inner.p_payments.length===0){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p","p_payments"],
      message:"Выберите способ оплаты чека"
    });
  }
  if(paidCents!==expectedPayCents){
    ctx.addIssue({
      code:z.ZodIssueCode.custom,
      path:["p","p_payments"],
      message:"Сумма по способам оплаты не совпадает с итоговой суммой чека"
    });
  }
});

function sanitizeValidatedSale(parsedData){
  const cleanItems=parsedData.p.p_items.map(it=>{
    const copy=Object.assign({},it);
    delete copy._meta;
    return copy;
  });
  const cleanP=Object.assign({},parsedData.p,{p_items:cleanItems});
  if(cleanP.p_due===undefined)delete cleanP.p_due;
  return Object.assign({},parsedData,{p:cleanP});
}

function validateSalePayload(payload){
  const result=SaleSchema.safeParse(payload);
  if(!result.success){
    const first=result.error.issues[0];
    return {
      ok:false,
      error:first?.message||"Ошибка проверки данных чека",
      issues:result.error.issues
    };
  }
  return {
    ok:true,
    data:sanitizeValidatedSale(result.data),
    issues:[]
  };
}

const exported={
  z,
  ALLOWED_PAYMENT_METHODS,
  isValidLuhn,
  SalePaymentSchema,
  SaleItemSchema,
  SaleArgsSchema,
  SaleSchema,
  validateSalePayload
};

if(root){
  root.ICaseSaleValidator=exported;
  if(root.App){
    Object.assign(root.App,{
      SalePaymentSchema,
      SaleItemSchema,
      SaleArgsSchema,
      SaleSchema,
      validateSalePayload
    });
  }
  if(root.module&&root.module.exports){
    root.module.exports=exported;
  }
}
})();
