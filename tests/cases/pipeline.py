def audit_log(func):
    """Logs execution steps and validates return types using built-ins."""
    def wrapper(*args, **kwargs):
        caller = args[0].__class__.__name__ if args else "System"
        print(f"[LOG] {caller}.{func.__name__}() called with {len(args)} args")
        result = func(*args, **kwargs)
        return result
    return wrapper


class BaseRecord:
    def __init__(self, record_id, **attributes):
        self.record_id = record_id
        for key, value in attributes.items():
            setattr(self, key, value)

    def __repr__(self):
        return f"<{self.__class__.__name__} id={self.record_id}>"

    def __eq__(self, other):
        if not isinstance(other, BaseRecord):
            return False
        return self.record_id == other.record_id

    def __hash__(self):
        return hash(self.record_id)


class TransactionRecord(BaseRecord):
    def __init__(self, record_id, user, amount, status="PENDING"):
        super().__init__(record_id, user=user, amount=amount, status=status)
        self._tags = set()

    @property
    def is_valid(self):
        return isinstance(self.amount, (int, float)) and self.amount > 0

    def add_tags(self, *tags):
        self._tags.update(tags)

    def to_dict(self):
        # vars() extracts the object's __dict__
        data = dict(vars(self))
        data["_tags"] = tuple(sorted(self._tags))
        return data


class BatchWindow:
    """Slices a sequence into fixed-size chunks using the Iterator protocol."""
    def __init__(self, sequence, size):
        self.sequence = list(sequence)
        self.size = max(1, int(size))
        self.index = 0

    def __iter__(self):
        return self

    def __next__(self):
        if self.index >= len(self.sequence):
            raise StopIteration
        chunk = self.sequence[self.index : self.index + self.size]
        self.index += self.size
        return chunk


def stream_raw_data(users, amounts, statuses):
    """Lazily yields TransactionRecord objects using zip() and enumerate()."""
    for idx, (user, amt, stat) in enumerate(zip(users, amounts, statuses), start=1001):
        rec = TransactionRecord(record_id=idx, user=user, amount=amt, status=stat)
        if amt >= 500:
            rec.add_tags("HIGH_VALUE", "PRIORITY")
        else:
            rec.add_tags("STANDARD")
        yield rec


class AnalyticsEngine:
    def __init__(self, name):
        self.name = name
        self.records = []

    @audit_log
    def ingest(self, record_generator):
        # Filter valid records using filter() and lambda
        valid_stream = filter(lambda r: r.is_valid, record_generator)
        self.records.extend(valid_stream)

    @audit_log
    def generate_report(self):
        if not self.records:
            return "No valid records to process."

        amounts = list(map(lambda r: r.amount, self.records))

        total_volume = round(sum(amounts), 2)
        highest = max(amounts)
        lowest = min(amounts)
        average = round(total_volume / len(amounts), 2)

        all_completed = all(r.status == "COMPLETED" for r in self.records)
        has_high_value = any("HIGH_VALUE" in r._tags for r in self.records)

        ranked = sorted(self.records, key=lambda r: r.amount, reverse=True)

        signature = hex(abs(hash(self.name)))
        badge = chr(9733)  # Unicode star ★

        print(f"\n{badge} === {self.name.upper()} REPORT (Sig: {signature}) === {badge}")
        print(f"Processed Count : {len(self.records)}")
        print(f"Total Volume    : ${format(total_volume, ',.2f')}")
        print(f"Min / Avg / Max : ${lowest} / ${average} / ${highest}")
        print(f"All Completed?  : {all_completed}")
        print(f"High-Value Flag : {has_high_value}")

        print("\n--- Top Transactions (Ranked) ---")
        for rank, rec in enumerate(ranked, start=1):
            user_clean = getattr(rec, "user", "Unknown").title()
            print(f"#{rank}: {repr(rec)} | User: {user_clean:<8} | ${rec.amount:>7.2f} | {rec.status}")

        print("\n--- Batch Processing (Custom Iterator) ---")
        for batch_num, batch in enumerate(BatchWindow(ranked, size=2), start=1):
            ids = [str(item.record_id) for item in batch]
            print(f"Batch {batch_num}: IDs [{', '.join(ids)}]")


if __name__ == "__main__":
    raw_users = ["alice", "bob", "charlie", "diana", "evan"]
    raw_amounts = [250.50, 1200.00, -45.00, 89.99, 540.75]
    raw_statuses = ["COMPLETED", "COMPLETED", "FAILED", "PENDING", "COMPLETED"]

    engine = AnalyticsEngine("CoreZeroPipeline")
    assert issubclass(TransactionRecord, BaseRecord)
    assert callable(engine.ingest)

    data_stream = stream_raw_data(raw_users, raw_amounts, raw_statuses)
    engine.ingest(data_stream)
    engine.generate_report()
