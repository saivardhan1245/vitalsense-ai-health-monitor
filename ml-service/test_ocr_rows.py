import unittest
from app import _reconstruct_ocr_rows


def _box(x, y, w=80, h=16):
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]


class TestReconstructOcrRows(unittest.TestCase):
    def test_reconstructs_10_lab_rows_with_slight_y_misalignment(self):
        rows_data = [
            ("Hemoglobin", "13.5", "g/dL", "13.0-17.0"),
            ("HbA1c", "6.8", "%", "4.0-5.6"),
            ("Fasting Glucose", "128", "mg/dL", "70-99"),
            ("Total Cholesterol", "225", "mg/dL", "Below 200"),
            ("HDL Cholesterol", "36", "mg/dL", "Above 40"),
            ("LDL Cholesterol", "148", "mg/dL", "Below 100"),
            ("Triglycerides", "190", "mg/dL", "Below 150"),
            ("Creatinine", "0.9", "mg/dL", "0.7-1.3"),
            ("TSH", "2.5", "mIU/L", "0.4-4.0"),
            ("Platelets", "240", "K/uL", "150-450"),
        ]
        detections = []
        for idx, (name, val, unit, ref) in enumerate(rows_data):
            y = 40 + idx * 30
            # Deliberately place cells out of X order and with slight Y jitter (+/- 2px)
            detections.append({"text": ref, "box": _box(420, y + 2)})
            detections.append({"text": name, "box": _box(20, y)})
            detections.append({"text": unit, "box": _box(300, y - 1)})
            detections.append({"text": val, "box": _box(210, y + 1)})

        text = _reconstruct_ocr_rows(detections)
        lines = text.split("\n")
        self.assertEqual(len(lines), 10)
        self.assertEqual(lines[0], "Hemoglobin 13.5 g/dL 13.0-17.0")
        self.assertEqual(lines[1], "HbA1c 6.8 % 4.0-5.6")
        self.assertEqual(lines[6], "Triglycerides 190 mg/dL Below 150")
        self.assertEqual(lines[7], "Creatinine 0.9 mg/dL 0.7-1.3")
        self.assertEqual(lines[8], "TSH 2.5 mIU/L 0.4-4.0")


if __name__ == "__main__":
    unittest.main()
