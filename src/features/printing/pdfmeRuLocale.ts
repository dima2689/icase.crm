import { checkUIOptions, type Lang } from '@pdfme/common';

/**
 * Полный русский словарь интерфейса визуального редактора и инспектора свойств @pdfme/ui v5.5.x.
 * Перекрывает все ключи Dict из @pdfme/common, @pdfme/ui и @pdfme/schemas.
 */
export const PDFME_RU_LABELS: Record<string, string> = {
  // Общие действия и панель элементов (@pdfme/ui)
  cancel: 'Отмена',
  close: 'Закрыть',
  set: 'Применить',
  clear: 'Очистить',
  field: 'поле_',
  fieldName: 'Ключ поля (переменная)',
  align: 'Выравнивание на макете',
  width: 'Ширина (мм)',
  height: 'Высота (мм)',
  opacity: 'Прозрачность',
  rotate: 'Поворот (°)',
  edit: 'Изменить',
  required: 'Обязательное поле',
  editable: 'Динамическое поле',
  plsInputName: 'Введите уникальное имя поля',
  fieldMustUniq: 'Имя поля должно быть уникальным',
  notUniq: '(Имя уже занято)',
  noKeyName: 'Без имени ключа',
  fieldsList: 'Элементы на макете',
  editField: 'Свойства элемента',
  type: 'Тип элемента',
  errorOccurred: 'Произошла ошибка в макете',
  errorBulkUpdateFieldName:
    'Не удалось применить: количество строк должно совпадать с числом элементов на странице.',
  commitBulkUpdateFieldName: 'Сохранить имена',
  bulkUpdateFieldName: 'Переименовать списком',
  addPageAfter: 'Добавить страницу после текущей',
  removePage: 'Удалить текущую страницу',
  removePageConfirm: 'Вы действительно хотите удалить эту страницу макета?',

  // Сообщения валидации (@pdfme/ui & @pdfme/schemas)
  'validation.uniqueName': 'Поле с таким ключом уже есть на макете',
  'validation.hexColor': 'Введите корректный HEX-цвет (например, #0F172A)',
  'validation.dateTimeFormat': 'Некорректный формат даты/времени',
  'validation.outOfBounds': 'Элемент выходит за границы листа (с учётом отступов)',

  // Общие свойства схем (@pdfme/schemas)
  'schemas.color': 'Цвет заливки / линии',
  'schemas.borderWidth': 'Толщина границы (мм)',
  'schemas.borderColor': 'Цвет границы',
  'schemas.backgroundColor': 'Цвет фона',
  'schemas.textColor': 'Цвет текста',
  'schemas.bgColor': 'Цвет подложки',
  'schemas.horizontal': 'По горизонтали',
  'schemas.vertical': 'По вертикали',
  'schemas.left': 'Слева',
  'schemas.center': 'По центру',
  'schemas.right': 'Справа',
  'schemas.top': 'Сверху',
  'schemas.middle': 'Посередине',
  'schemas.bottom': 'Снизу',
  'schemas.padding': 'Внутренние отступы (мм)',
  'schemas.radius': 'Скругление углов (мм)',

  // Текст (@pdfme/schemas/text)
  'schemas.text.fontName': 'Шрифт (начертание)',
  'schemas.text.size': 'Размер (пт)',
  'schemas.text.spacing': 'Межбуквенный',
  'schemas.text.textAlign': 'Выравнивание текста',
  'schemas.text.verticalAlign': 'Вертикальное выравнивание',
  'schemas.text.lineHeight': 'Межстрочный интервал',
  'schemas.text.min': 'Мин. (пт)',
  'schemas.text.max': 'Макс. (пт)',
  'schemas.text.fit': 'Автоподгонка',
  'schemas.text.dynamicFontSize': 'Авторазмер шрифта под рамку',
  'schemas.text.format': 'Начертание и выравнивание (зачёркнутый / подчёркнутый)',

  // Текст с переменными (@pdfme/schemas/multiVariableText)
  'schemas.mvt.typingInstructions':
    'Вводите переменные в фигурных скобках, например: {model} • {storage} • АКБ {battery}',
  'schemas.mvt.sampleField': 'Шаблон строки с переменными',
  'schemas.mvt.variablesSampleData': 'Тестовые значения переменных',

  // Штрихкоды и QR (@pdfme/schemas/barcodes)
  'schemas.barcodes.barColor': 'Цвет штрихов',
  'schemas.barcodes.includetext': 'Показывать цифры под штрихкодом',

  // Таблицы (@pdfme/schemas/tables)
  'schemas.table.alternateBackgroundColor': 'Цвет чётных строк (зебра)',
  'schemas.table.tableStyle': 'Рамка таблицы',
  'schemas.table.showHead': 'Показывать шапку',
  'schemas.table.repeatHead': 'Повторять шапку на стр.',
  'schemas.table.headStyle': 'Стиль шапки таблицы',
  'schemas.table.bodyStyle': 'Стиль строк таблицы',
  'schemas.table.columnStyle': 'Выравнивание по столбцам',

  // Дата, списки и группы (на случай кастомного JSON)
  'schemas.date.format': 'Формат даты',
  'schemas.date.locale': 'Язык даты',
  'schemas.select.options': 'Варианты списка',
  'schemas.select.optionPlaceholder': 'Введите вариант',
  'schemas.radioGroup.groupName': 'Имя группы выбора',
};

/**
 * Названия плагинов (схем) на русском языке для боковой панели инструментов и инспектора Designer.
 */
export const PDFME_RU_PLUGIN_NAMES = {
  text: 'Текст',
  multiVariableText: 'Текст с переменными',
  table: 'Таблица',
  code128: 'Штрихкод (Code128)',
  ean13: 'Штрихкод (EAN-13)',
  qrcode: 'QR-код',
  image: 'Картинка / Логотип',
  line: 'Линия',
  rectangle: 'Прямоугольник',
  ellipse: 'Круг / Овал',
} as const;

/**
 * Возвращает код языка для options.lang в @pdfme/ui:
 * если текущая сборка @pdfme/common поддерживает 'ru' — передаёт 'ru',
 * иначе безопасно возвращает 'en' (все надписи полностью перекрываются через options.labels = PDFME_RU_LABELS).
 */
export function resolvePdfmeBaseLang(): Lang {
  try {
    checkUIOptions({ lang: 'ru' });
    return 'ru' as unknown as Lang;
  } catch {
    return 'en';
  }
}
